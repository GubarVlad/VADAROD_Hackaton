const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const out=path.join(require('node:os').tmpdir(),'vadarod-sms-layout');fs.mkdirSync(out,{recursive:true});
(async()=>{
 const b=await chromium.launch({channel:'chrome',headless:true});
 try{
 for(const [width,height] of [[320,568],[375,667],[390,844],[412,915]]){
  const p=await b.newPage({viewport:{width,height},deviceScaleFactor:1});p.setDefaultTimeout(6000);
  let decisions=0,smsRequests=0;
  await p.route('**/v1/sessions**',async r=>{
   const url=new URL(r.request().url()),method=r.request().method();
   const send=o=>r.fulfill({json:o});
   if(method==='POST'&&url.pathname==='/v1/sessions')return send({session_id:'layout-test',...r.request().postDataJSON()});
   if(url.pathname.endsWith('/settings'))return send({allow_history:true,allow_balance:true,allow_payments:true,limit_minor:100000});
   if(url.pathname.endsWith('/audit'))return send([]);
   if(url.pathname.endsWith('/messages'))return send({status:'confirmation_required',message:'Черновик готов.',trace_id:'test',facts:{},options:[],assumptions:[],steps:[],draft:{document_id:1,draft_id:'layout-draft',recipient:'ООО Тест',recipient_account:'BY44DEMO00000000000000000001',recipient_unp:'990000001',amount:r.request().postDataJSON().message.includes('Измени сумму')?'150.00':'50.00',currency:'BYN',purpose:'Перевод средств',recipient_warning:null}});
   if(url.pathname.endsWith('/sms')){smsRequests++;assert.equal(r.request().postDataJSON().reviewed_recipient,true);return send({demo_code:'4829',expires_in:300});}
   if(url.pathname.endsWith('/decision')){decisions++;return send({status:'executed',message:'Тестовая заглушка: подтверждение проверено.',trace_id:'test',facts:{},options:[],assumptions:[],steps:[],draft:null});}
   if(method==='GET')return send([]);
   throw Error('Unexpected mocked route '+url.pathname);
  });
  await p.goto('http://127.0.0.1:5173/compat.html?demo=1&v=smsfix');
  await p.getByRole('button',{name:'Открыть ИИ-ассистента'}).click();
  const closeTour=p.getByRole('button',{name:'Закрыть обучение'});if(await closeTour.isVisible())await closeTour.click();
  const skip=p.getByRole('button',{name:'Пропустить',exact:true});if(await skip.isVisible())await skip.click();
  await p.getByPlaceholder(/Спросите помощника/).fill('Переведи второму 50 рублей');
  await p.getByRole('button',{name:'Отправить',exact:true}).click();
  if(width===390){
   await p.getByLabel('Я сверил реквизиты').check();
   await p.getByPlaceholder(/Спросите помощника/).fill('Измени сумму платежа на 150 рублей');
   await p.getByRole('button',{name:'Отправить',exact:true}).click();
   await p.getByRole('region',{name:'Черновик платежа'}).last().waitFor().catch(()=>{});
   await p.waitForTimeout(100);
   const cards=p.locator('section[aria-label="Черновик платежа"]');assert.equal(await cards.count(),2);
   for(const card of await cards.all()){assert((await card.innerText()).includes('150.00'));assert(await card.getByRole('button',{name:'Провести перевод',exact:true}).isDisabled());}
   console.log('PASS amount edit: both existing and new cards show 150.00, review reset.');
  }
  const proceed=p.getByRole('button',{name:'Провести перевод',exact:true}).last();await proceed.waitFor();
  assert.equal(smsRequests,0);assert(await proceed.isDisabled());
  await p.getByLabel('Я сверил реквизиты').last().check();assert.equal(smsRequests,0);
  await proceed.click();
  const dialog=p.getByRole('dialog',{name:'Подтверждение по СМС',exact:true});await dialog.waitFor();
  const banner=p.getByRole('button',{name:'Вставить код 4829',exact:true});await banner.waitFor();await p.waitForTimeout(300);
  async function check(){
   const rects=await dialog.evaluate(el=>{
    const root=el.getBoundingClientRect();
    const sheet=el.lastElementChild.getBoundingClientRect();
    const notify=el.querySelector('button[aria-label="Скрыть уведомление СМС"]').parentElement.parentElement.getBoundingClientRect();
    return {root:{x:root.x,y:root.y,w:root.width,h:root.height},sheet:{x:sheet.x,y:sheet.y,w:sheet.width,h:sheet.height},banner:{x:notify.x,y:notify.y,w:notify.width,h:notify.height},vw:innerWidth,vh:innerHeight};
   });
   for(const key of ['banner','sheet']){const r=rects[key];assert(r.x>=-1&&r.x+r.w<=rects.vw+1,JSON.stringify(rects));assert(r.y>=-1&&r.y+r.h<=rects.vh+1,JSON.stringify(rects));}
   assert(rects.banner.y+rects.banner.h<=rects.sheet.y+1,JSON.stringify(rects));
   return rects;
  }
  await check();await p.screenshot({path:path.join(out,`sms-${width}.png`)});
  if(width===390){await p.setViewportSize({width,height:420});await p.waitForTimeout(300);await check();await p.getByLabel('Цифра кода 1').scrollIntoViewIfNeeded();await p.screenshot({path:path.join(out,'sms-keyboard-height.png')});await p.setViewportSize({width,height});}
  assert.equal(decisions,0);
  if(width===320){
   for(let i=1;i<=4;i++)await p.getByLabel(`Цифра кода ${i}`).fill('0');
   assert.equal(decisions,0);await p.getByRole('button',{name:'Подтвердить и подписать',exact:true}).click();
   await p.getByText('Неверный код.',{exact:false}).waitFor();assert.equal(decisions,0);
  }
  await banner.click();assert.equal(decisions,0);
  await p.getByRole('button',{name:'Подтвердить и подписать',exact:true}).click();
  await dialog.waitFor({state:'hidden'});assert.equal(decisions,1);assert.equal(smsRequests,1);
  console.log('PASS',width,'SMS centered, no clipping/overlap, one mocked confirmation.');await p.close();
 }
 }finally{await b.close();}
})().catch(e=>{console.error(e);process.exit(1)});
