const apiBase =
  window.location.hostname === '127.0.0.1' &&
  ['18600', '18625'].includes(window.location.port)
    ? ''
    : 'http://127.0.0.1:18600';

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
const canvasWrap = document.getElementById('canvasWrap');
const edgesSvg = document.getElementById('edgesSvg');

let allEvents = [];
let activeTraceFilter = null;
let lastActiveNode = 'user';
const nodeTimers = new Map();
const edgeMap = new Map();

function centerOf(nodeEl) {
  const wrapRect = canvasWrap.getBoundingClientRect();
  const rect = nodeEl.getBoundingClientRect();
  return {
    x: rect.left - wrapRect.left + rect.width / 2,
    y: rect.top - wrapRect.top + rect.height / 2,
  };
}

function drawEdges() {
  edgesSvg.innerHTML = '';
  edgeMap.clear();
  for (const [fromId, toId] of EDGES) {
    const fromEl = document.querySelector(`[data-node="${fromId}"]`);
    const toEl = document.querySelector(`[data-node="${toId}"]`);
    if (!fromEl || !toEl) continue;
    const a = centerOf(fromEl);
    const b = centerOf(toEl);
    const midY = (a.y + b.y) / 2;
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', `M ${a.x} ${a.y} C ${a.x} ${midY}, ${b.x} ${midY}, ${b.x} ${b.y}`);
    path.setAttribute('class', 'edge-line');
    edgesSvg.appendChild(path);
    edgeMap.set(`${fromId}->${toId}`, path);
    edgeMap.set(`${toId}->${fromId}`, path);
  }
}

function pulseNode(nodeId, event) {
  const el = document.querySelector(`[data-node="${nodeId}"]`);
  if (!el) return;
  el.classList.add('active');
  el.classList.remove('risk-GREEN', 'risk-YELLOW', 'risk-RED');
  if (event.risk_level) {
    el.classList.add(`risk-${event.risk_level}`);
  }
  const meta = document.getElementById(`meta-${nodeId}`);
  if (meta && event.detail) {
    meta.textContent = event.detail;
  }

  const edge = edgeMap.get(`${lastActiveNode}->${nodeId}`);
  if (edge) {
    edge.classList.add('active');
    setTimeout(() => edge.classList.remove('active'), 1100);
  }
  lastActiveNode = nodeId;

  clearTimeout(nodeTimers.get(nodeId));
  nodeTimers.set(
    nodeId,
    setTimeout(() => el.classList.remove('active'), 1800)
  );
}

function renderFeed() {
  const filtered = activeTraceFilter
    ? allEvents.filter((e) => e.trace_id === activeTraceFilter)
    : allEvents;
  eventList.innerHTML = '';
  for (const ev of [...filtered].reverse()) {
    const li = document.createElement('li');
    const isErr = ev.status >= 400;
    li.className = `event-item ${isErr ? 'status-err' : ''} ${
      ev.risk_level ? `risk-${ev.risk_level}` : ''
    }`;
    li.innerHTML = `
      <div class="event-top">
        <span class="event-node">${ev.node_title}</span>
        <span class="event-time">${ev.timestamp}</span>
      </div>
      <div class="event-detail">${ev.detail || ev.step}</div>
      <div class="event-meta">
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
  if (allEvents.length > 150) allEvents.shift();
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

clearFilterBtn.addEventListener('click', () => {
  activeTraceFilter = null;
  traceFilterEl.hidden = true;
  renderFeed();
});

clearBtn.addEventListener('click', () => {
  allEvents = [];
  activeTraceFilter = null;
  traceFilterEl.hidden = true;
  renderFeed();
});

demoFlowBtn.addEventListener('click', () => {
  const traceId = `demo_${Date.now().toString(16)}`;
  const steps = [
    ['user_ui', 'Web / Mobile Chat UI', 'Запрос: «Оплати ООО Альфа 50 BYN»', 200, null],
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
    }, idx * 420);
  });
});

init();
