// Touch layout check on every common phone size, with real touches in headless Chrome (sizes only, not real devices).
// Usage: npx vite --port 5199 --strictPort   then   node tools/phones.mjs [part/parts]   e.g. 1/2 and 2/2 side by side
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
const WS=createRequire(import.meta.url)('ws'), [part,parts]=(process.argv[2]||'1/1').split('/').map(Number);
// landscape CSS size, side inset (notch / camera hole), bottom inset
const D=[
['iPhone SE 1 / 5s',568,320,0,0],['iPhone 6-8, SE 2-3',667,375,0,0],['iPhone 6-8 Plus',736,414,0,0],
['iPhone X, XS, 11 Pro, 12-13 mini',812,375,50,21],['iPhone XR, 11, XS/11 Pro Max',896,414,48,21],['iPhone 12, 13, 14, 16e',844,390,47,21],
['iPhone 14 Pro, 15, 16',852,393,59,21],['iPhone 12-13 Pro Max, 14 Plus',926,428,47,21],['iPhone 14-15 Pro Max, 15-16 Plus',932,430,59,21],
['iPhone 16 Pro, 17, 17 Pro',874,402,62,21],['iPhone Air',912,420,68,29],['iPhone 16-17 Pro Max',956,440,62,21],
['Android small 640x360',640,360,0,0],['Android 16:9 732x412',732,412,0,0],['Galaxy S8-S10 740x360',740,360,28,0],['Galaxy S20-S25 780x360',780,360,32,0],
['Galaxy / Redmi 800x360',800,360,32,0],['Galaxy S Ultra 824x384',824,384,32,0],['Xiaomi 851x393',851,393,32,0],['Redmi / Xiaomi 873x393',873,393,32,0],
['Pixel 6-9 915x412',915,412,40,0],['Galaxy A / Plus 892x412',892,412,32,0],['OnePlus / Oppo 919x412',919,412,36,0],['Huge Android 960x432',960,432,36,0],
['Z Flip 1004x412',1004,412,36,0],['Z Fold cover 882x344',882,344,30,0],['Z Fold open 832x748',832,748,0,0]];
const port=9300+Math.floor(Math.random()*600), ch=spawn('google-chrome-stable',['--headless=new',`--remote-debugging-port=${port}`,`--user-data-dir=${mkdtempSync('/tmp/chr-')}`,'--enable-unsafe-swiftshader','--no-first-run','--mute-audio','about:blank'],{stdio:'ignore'});
setTimeout(()=>{console.log('TIMEOUT');ch.kill('SIGKILL');process.exit(1);},55000);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
try{
 let tg;for(let i=0;i<40&&!tg;i++){await sleep(250);tg=await fetch(`http://127.0.0.1:${port}/json`).then(r=>r.json()).then(l=>l.find(t=>t.type==='page')).catch(()=>0);}
 const ws=new WS(tg.webSocketDebuggerUrl);await new Promise(r=>ws.on('open',r));
 let n=0;const w=new Map();ws.on('message',m=>{m=JSON.parse(m);if(w.has(m.id)){w.get(m.id)(m);w.delete(m.id);}});
 const c=(method,params={})=>new Promise((r,j)=>{const i=++n;w.set(i,m=>m.error?j(new Error(method+': '+m.error.message)):r(m.result));ws.send(JSON.stringify({id:i,method,params}));});
 const ev=async e=>{const r=await c('Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description);return r.result.value;};
 const size=async(W,H,s,b)=>{await c('Emulation.setDeviceMetricsOverride',{width:W,height:H,deviceScaleFactor:1,mobile:true});await c('Emulation.setSafeAreaInsetsOverride',{insets:{left:s,right:s,top:0,bottom:b}});};
 await c('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});
 await size(844,390,47,21);await c('Page.enable');await c('Page.addScriptToEvaluateOnNewDocument',{source:`for(const P of [WebGL2RenderingContext.prototype,WebGLRenderingContext.prototype])for(const k of ['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced'])if(P[k])P[k]=()=>{};`});await c('Page.navigate',{url:'http://localhost:5199/?touch&lang=en#friendly'});
 for(let i=0;i<80;i++){await sleep(500);if(await ev(`!!document.getElementById('pl-start-btn')?.offsetParent`))break;}
 await sleep(1500);await ev(`document.getElementById('pl-start-btn').click()`);
 for(let i=0;i<80;i++){await sleep(500);if(await ev(`!document.getElementById('touchUi').hidden&&!!window.__padel?.().world`))break;}
 await sleep(1500);await ev(`document.querySelector('.tt-ok')?.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))`);
 await ev(`window.requestAnimationFrame=()=>0`);  // stop the game loop: only the layout is measured
 let bad=0,rows=0;
 for(const [name,W,H0,s,b] of D.filter((_,i)=>i%parts===part-1))for(const [mode,H] of [['full',H0],['bars',H0-56]]){
  await size(W,H,s,b);await sleep(120);const issues=[];
  const env=await ev(`(()=>{const d=document.createElement('div');d.style.cssText='position:fixed;left:env(safe-area-inset-left);width:0;height:0';document.body.append(d);const x=d.getBoundingClientRect().left;d.remove();return [x,innerWidth,innerHeight]})()`);
  if(env[0]!==s||env[1]!==W||env[2]!==H)issues.push('emulation '+env);
  let worst=0;
  for(const [fx,fy] of [[.12,.45],[.2,.7],[.35,.9]]){const x=Math.round(Math.max(s+5,W*fx)),y=Math.round(H*fy);
   await c('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
   const r=await ev(`(()=>{const b=document.querySelector('.tc-base'),r=b.getBoundingClientRect();return b.hidden?null:[r.left+r.width/2,r.top+r.height/2]})()`);
   await c('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   if(!r)issues.push(`no stick at ${x},${y}`);else worst=Math.max(worst,Math.hypot(r[0]-x,r[1]-y));}
  if(worst>2)issues.push(`stick ${worst.toFixed(0)}px off`);
  issues.push(...await ev(`(()=>{const o=[],s=${s},b=${b},vis=e=>e&&e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
   const items=[...document.querySelectorAll('#touchUi .tc-btn, #tlBar button')].filter(vis).map(e=>{const r=e.getBoundingClientRect();return{n:e.textContent.trim().slice(0,9),round:!!e.closest('.tc-btns'),l:r.left,r:r.right,t:r.top,b:r.bottom,w:r.width}});
   if(items.length<12)o.push('only '+items.length+' buttons');
   for(const i of items){if(i.l<s-1||i.r>innerWidth-s+1||i.t<-1||i.b>innerHeight-b+1)o.push(i.n+' outside safe area');}
   for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++){const a=items[i],c=items[j];
    const hit=a.round&&c.round?Math.hypot((a.l+a.r-c.l-c.r)/2,(a.t+a.b-c.t-c.b)/2)<(a.w+c.w)/2-2:a.l<c.r-1&&c.l<a.r-1&&a.t<c.b-1&&c.t<a.b-1;
    if(hit)o.push(a.n+' x '+c.n);}
   const z=document.querySelector('.tc-zone').getBoundingClientRect();for(const i of items)if(i.round&&i.l<z.right-1)o.push(i.n+' in stick zone');
   return o})()`));
  rows++;if(issues.length)bad++;console.log((issues.length?'BAD ':'ok  ')+name.padEnd(36)+mode+' '+W+'x'+H+'  '+issues.join('; '));
 }
 console.log(`${rows-bad}/${rows} ok`);process.exitCode=bad?1:0;
}finally{ch.kill('SIGKILL');}
process.exit(process.exitCode);
