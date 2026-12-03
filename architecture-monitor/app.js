const apiBase =
  window.location.hostname === '127.0.0.1' &&
  ['18600', '18625'].includes(window.location.port)
    ? ''
    : 'http://127.0.0.1:18600';

const PHONE_META = {
  phone1: { label: 'iPhone 1', color: '#38bdf8' },
  phone2: { label: 'iPhone 2', color: '#a855f7' },
  phone3: { label: 'iPhone 3', color: '#f59e0b' },
  phone4: { label: 'iPhone 4', color: '#10b981' },
  default: { label: 'Web', color: '#4d9ca6' },
};

const EDGES = [
  ['user', 'user_ui'],
  ['user_ui', 'guardrails'],
  ['guardrails', 'router_agent'],
  ['router_agent', 'knowledge_base'],
  ['router_agent', 'db_retrieval'],
  ['db_retrieval', 'validator'],
  ['validator', 'db_retrieval'],
  ['router_agent', 'core_agent'],
  ['core_agent', 'risk_engine'],
  ['risk_engine', 'draft_service'],
  ['draft_service', 'user_ui'],
  ['user_ui', 'bank_gateway'],
  ['bank_gateway', 'mock_bank'],
];

const eventList = document.getElementById('eventList');
const connStatus = document.getElementById('connStatus');
const liveDot = document.getElementById('liveDot');
const traceFilterEl = document.getElementById('traceFilter');
const traceFilterLabel = document.getElementById('traceFilterLabel');
const clearFilterBtn = document.getElementById('clearFilterBtn');
const clearBtn = document.getElementById('clearBtn');
const demoFlowBtn = document.getElementById('demoFlowBtn');
const demoMultiBtn = document.getElementById('demoMultiBtn');
const phoneLegend = document.getElementById('phoneLegend');
const canvasWrap = document.getElementById('canvasWrap');
const edgesSvg = document.getElementById('edgesSvg');

let allEvents = [];
let activeTraceFilter = null;
let activePhoneFilter = null;
const lastActiveByPhone = new Map();
const nodePhones = new Map(); // nodeId -> Map<phoneKey, timeoutId>
const edgeDMap = new Map();   // canonical "a->b" -> svg d string
const edgePhones = new Map(); // canonicalEdgeKey -> Map<phoneKey, timeoutId>
const chipTimers = new Map();

function phoneKeyOf(ev) {
  return ev && ev.phone_id && PHONE_META[ev.phone_id] ? ev.phone_id : 'default';
}

function canonicalEdgeKey(a, b) {
  return `${a}<->${b}`;
}

function centerOf(nodeEl) {
  const wrapRect = canvasWrap.getBoundingClientRect();
  const rect = nodeEl.getBoundingClientRect();
  return {
    x: rect.left - wrapRect.left + rect.width / 2,
    y: rect.top - wrapRect.top + rect.height / 2,
  };
}

function ensureNodePinsContainer(el) {
  let pins = el.querySelector('.node-phones');
  if (!pins) {
    pins = document.createElement('div');
    pins.className = 'node-phones';
    el.appendChild(pins);
  }
  return pins;
}

function renderNodeContours(nodeId) {
  const el = document.querySelector(`[data-node="${nodeId}"]`);
  if (!el) return;
  const activeMap = nodePhones.get(nodeId);
  const activeKeys = activeMap ? [...activeMap.keys()] : [];
  const pins = ensureNodePinsContainer(el);
  pins.innerHTML = '';

  if (!activeKeys.length) {
    el.classList.remove('active');
    el.style.boxShadow = '';
    el.style.borderColor = '';
    return;
  }

  el.classList.add('active');
  const firstColor = PHONE_META[activeKeys[0]].color;
  el.style.borderColor = firstColor;

  // Контур на контуре: концентрические кольца для каждого активного телефона
  const shadows = activeKeys.map((pk, idx) => {
    const color = PHONE_META[pk].color;
    const spread = 3 + idx * 4;
    return `0 0 0 ${spread}px ${color}`;
  });
  shadows.push(`0 0 18px ${firstColor}55`);
  el.style.boxShadow = shadows.join(', ');

  for (const pk of activeKeys) {
    const pin = document.createElement('span');
    pin.className = 'node-phone-pin';
    pin.style.color = PHONE_META[pk].color;
    pin.style.background = PHONE_META[pk].color;
    pin.title = PHONE_META[pk].label;
    pins.appendChild(pin);
  }
}

function renderEdgeOverlays() {
  edgesSvg.querySelectorAll('.edge-overlay').forEach((el) => el.remove());
  for (const [key, pMap] of edgePhones.entries()) {
    const d = edgeDMap.get(key);
    const activeKeys = [...pMap.keys()];
    if (!d || !activeKeys.length) continue;
    // Рисуем внешние более толстые контуры сначала, затем внутренние тоньше — «контур на контуре»
    const total = activeKeys.length;
    for (let i = total - 1; i >= 0; i--) {
      const pk = activeKeys[i];
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', d);
      path.setAttribute('class', 'edge-overlay');
      path.setAttribute('stroke', PHONE_META[pk].color);
      path.setAttribute('stroke-width', String(2.5 + i * 3.5));
      edgesSvg.appendChild(path);
    }
  }
}

function drawEdges() {
  edgesSvg.innerHTML = '';
  edgeDMap.clear();
  for (const [fromId, toId] of EDGES) {
    const fromEl = document.querySelector(`[data-node="${fromId}"]`);
    const toEl = document.querySelector(`[data-node="${toId}"]`);
    if (!fromEl || !toEl) continue;
    const a = centerOf(fromEl);
    const b = centerOf(toEl);
    const midY = (a.y + b.y) / 2;
    const d = `M ${a.x} ${a.y} C ${a.x} ${midY}, ${b.x} ${midY}, ${b.x} ${b.y}`;
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    path.setAttribute('class', 'edge-line');
    edgesSvg.appendChild(path);
    edgeDMap.set(canonicalEdgeKey(fromId, toId), d);
    edgeDMap.set(canonicalEdgeKey(toId, fromId), d);
  }
  renderEdgeOverlays();
}

function pulseChip(phoneKey) {
  if (phoneKey === 'default') return;
  const chip = phoneLegend?.querySelector(`[data-phone="${phoneKey}"]`);
  if (!chip) return;
  chip.classList.add('pulsing');
  clearTimeout(chipTimers.get(phoneKey));
  chipTimers.set(
    phoneKey,
    setTimeout(() => chip.classList.remove('pulsing'), 1800)
  );
}

function pulseNode(nodeId, event) {
  const el = document.querySelector(`[data-node="${nodeId}"]`);
  if (!el) return;
  const pk = phoneKeyOf(event);
  pulseChip(pk);

  el.classList.remove('risk-GREEN', 'risk-YELLOW', 'risk-RED');
  if (event.risk_level) {
    el.classList.add(`risk-${event.risk_level}`);
  }
  const meta = document.getElementById(`meta-${nodeId}`);
  if (meta && event.detail) {
    meta.textContent = event.detail;
  }

  let map = nodePhones.get(nodeId);
  if (!map) {
    map = new Map();
    nodePhones.set(nodeId, map);
  }
  clearTimeout(map.get(pk));
  map.set(
    pk,
    setTimeout(() => {
      map.delete(pk);
      renderNodeContours(nodeId);
    }, 2600)
  );
  renderNodeContours(nodeId);

  const prevNode = lastActiveByPhone.get(pk) || 'user';
  const eKey = canonicalEdgeKey(prevNode, nodeId);
  if (edgeDMap.has(eKey)) {
    let eMap = edgePhones.get(eKey);
    if (!eMap) {
      eMap = new Map();
      edgePhones.set(eKey, eMap);
    }
    clearTimeout(eMap.get(pk));
    eMap.set(
      pk,
      setTimeout(() => {
        eMap.delete(pk);
        renderEdgeOverlays();
      }, 1500)
    );
    renderEdgeOverlays();
  }
  lastActiveByPhone.set(pk, nodeId);
}

function renderFeed() {
  let filtered = allEvents;
  if (activeTraceFilter) {
    filtered = filtered.filter((e) => e.trace_id === activeTraceFilter);
  }
  if (activePhoneFilter) {
    filtered = filtered.filter((e) => phoneKeyOf(e) === activePhoneFilter);
  }
  eventList.innerHTML = '';
  for (const ev of [...filtered].reverse()) {
    const li = document.createElement('li');
    const pk = phoneKeyOf(ev);
    const pMeta = PHONE_META[pk];
    const isErr = ev.status >= 400;
    li.className = `event-item ${isErr ? 'status-err' : ''} ${
      ev.risk_level ? `risk-${ev.risk_level}` : ''
    }`;
    li.style.borderLeft = `3px solid ${pMeta.color}`;
    li.innerHTML = `
      <div class="event-top">
        <span class="event-node">${ev.node_title}</span>
        <span class="event-time">${ev.timestamp}</span>
      </div>
      <div class="event-detail">${ev.detail || ev.step}</div>
      <div class="event-meta">
        ${
          pk !== 'default'
            ? `<span class="event-phone-badge" style="background:${pMeta.color}22;color:${pMeta.color};border:1px solid ${pMeta.color}55">${pMeta.label}</span>`
            : ''
        }
        <span class="pill-status ${isErr ? 'pill-err' : 'pill-200'}">HTTP ${ev.status}</span>
        ${ev.duration_ms ? `<span>${ev.duration_ms} мс</span>` : ''}
        <span>trace: ${String(ev.trace_id).slice(0, 8)}</span>
      </div>
    `;
    li.addEventListener('click', () => {
      activeTraceFilter = ev.trace_id;
      traceFilterLabel.textContent = `trace: ${String(ev.trace_id).slice(0, 8)}`;
      traceFilterEl.hidden = false;
      renderFeed();
    });
    eventList.appendChild(li);
  }
}

function handleIncomingEvent(ev, animate = true) {
  allEvents.push(ev);
  if (allEvents.length > 180) allEvents.shift();
  if (animate) {
    pulseNode(ev.node_id, ev);
  }
  renderFeed();
}

async function init() {
  drawEdges();
  window.addEventListener('resize', drawEdges);

  try {
    const res = await fetch(`${apiBase}/v1/telemetry/events`);
    if (res.ok) {
      const initial = await res.json();
      initial.forEach((ev) => handleIncomingEvent(ev, false));
    }
  } catch {
    // ignore initial load error
  }

  const es = new EventSource(`${apiBase}/v1/telemetry/stream`);
  es.onopen = () => {
    liveDot.classList.add('connected');
    connStatus.textContent = 'Подключено в реальном времени (SSE)';
  };
  es.onmessage = (msg) => {
    try {
      const ev = JSON.parse(msg.data);
      handleIncomingEvent(ev, true);
    } catch {
      // ignore malformed event
    }
  };
  es.onerror = () => {
    liveDot.classList.remove('connected');
    connStatus.textContent = 'Переподключение к серверу...';
  };
}

phoneLegend?.addEventListener('click', (e) => {
  const btn = e.target.closest('.phone-chip');
  if (!btn) return;
  const pk = btn.getAttribute('data-phone');
  activePhoneFilter = activePhoneFilter === pk ? null : pk;
  phoneLegend.querySelectorAll('.phone-chip').forEach((el) => {
    el.classList.toggle('selected', el.getAttribute('data-phone') === activePhoneFilter);
  });
  renderFeed();
});

clearFilterBtn.addEventListener('click', () => {
  activeTraceFilter = null;
  traceFilterEl.hidden = true;
  renderFeed();
});

clearBtn.addEventListener('click', () => {
  allEvents = [];
  activeTraceFilter = null;
  activePhoneFilter = null;
  phoneLegend?.querySelectorAll('.phone-chip').forEach((el) => el.classList.remove('selected'));
  traceFilterEl.hidden = true;
  renderFeed();
});

function runDemoTrace(phoneId, delayOffsetMs, label) {
  const traceId = `${phoneId || 'demo'}_${Date.now().toString(16)}`;
  const steps = [
    ['user_ui', 'Web / Mobile Chat UI', `${label}: «Оплати ООО Альфа 50 BYN»`, 200, null],
    ['guardrails', 'Профиль и Политики безопасности', 'Баланс: вкл, История: вкл, Лимит: 2000 BYN', 200, null],
    ['router_agent', 'Router & Intent Agent (Внешний ИИ)', 'Интент: payment | Получатель: ООО Альфа', 200, null],
    ['knowledge_base', 'База знаний возможностей', 'Правило prepare_payment найдено', 200, null],
    ['db_retrieval', 'БД контрагентов и истории', 'Найден контрагент и история оплат', 200, null],
    ['validator', 'Служба верификации и санитайзинга', 'IBAN и УНП подтверждены', 200, null],
    ['core_agent', 'Core Reasoning Agent (Ядро ИИ)', 'Сформирован Chain-of-Thought', 200, null],
    ['risk_engine', 'Движок скоринга рисков', 'Уровень риска: GREEN', 200, 'GREEN'],
    ['draft_service', 'Draft & Payment Order Service', 'Черновик сохранён без списания', 200, null],
    ['bank_gateway', 'Bank API Gateway', 'Подтверждение OTP по СМС', 200, null],
    ['mock_bank', 'Mock Core Banking System', 'Проводка исполнена (200 OK)', 200, null],
  ];
  steps.forEach(([node_id, node_title, detail, status, risk_level], idx) => {
    setTimeout(() => {
      handleIncomingEvent(
        {
          timestamp: new Date().toLocaleTimeString('ru-RU'),
          trace_id: traceId,
          phone_id: phoneId,
          step: node_id,
          node_id,
          node_title,
          detail,
          status,
          duration_ms: 12 + idx * 7,
          risk_level,
        },
        true
      );
    }, delayOffsetMs + idx * 360);
  });
}

demoFlowBtn.addEventListener('click', () => {
  runDemoTrace('phone1', 0, 'iPhone 1');
});

demoMultiBtn?.addEventListener('click', () => {
  runDemoTrace('phone1', 0, 'iPhone 1');
  runDemoTrace('phone2', 140, 'iPhone 2');
  runDemoTrace('phone3', 280, 'iPhone 3');
  runDemoTrace('phone4', 420, 'iPhone 4');
});

init();
