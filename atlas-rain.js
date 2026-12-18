'use strict';
// Draw pre-rendered trails rather than laying out or repainting individual glyphs each frame.
(() => {
  const root = document.documentElement;
  const main = document.querySelector('.main');
  const thread = document.querySelector('#thread');
  const setup = document.querySelector('#setupOverlay');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const canvas = document.createElement('canvas');
  canvas.className = 'home-rain';
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const glyphs = '0123456789XYZAHKMRNUVトネリカツフヌスコキナサホシオケミワソメエアマユノテタチ+*.:=-';
  const cell = 19;
  let columns = [], frame = 0, last = 0, width, height, theme;

  function layout() {
    if (!canvas.isConnected) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (width === w && height === h && theme === root.dataset.theme) return;
    width = w; height = h; theme = root.dataset.theme;
    const scale = Math.min(devicePixelRatio, 1.5, Math.sqrt(3000000 / Math.max(1,w*h)));
    canvas.width = Math.round(w*scale);
    canvas.height = Math.round(h*scale);
    ctx.setTransform(scale,0,0,scale,0,0);
    const trails = Array.from({length: 18}, () => {
      const strip = document.createElement('canvas');
      const count = 13 + Math.floor(Math.random()*28);
      strip.width = cell*2; strip.height = cell*count*2;
      const g = strip.getContext('2d');
      g.scale(2,2);
      g.font = 'bold 12px Consolas, monospace';
      g.textAlign = 'center';
      g.fillStyle = theme === 'light' ? '#302943' : '#efedf4';
      for (let i=0; i<count; i++) {
        g.globalAlpha = i===count-1 ? .48 : (.06+Math.random()*.24)*Math.pow(i/count,1.25);
        g.fillText(glyphs[Math.floor(Math.random()*glyphs.length)],cell/2,i*cell+14);
      }
      return strip;
    });
    columns = [];
    for(let x=0;x<w;x+=cell){
      if(Math.random()<.19) continue;
      const strip = trails[Math.floor(Math.random()*trails.length)];
      const length = strip.height/2;
      columns.push({x,strip,length,y:Math.random()*(h+length)-length,speed:24+Math.random()*48});
    }
  }
  function draw(now) {
    frame = requestAnimationFrame(draw);
    if(now-last < 1000/30-1) return;
    const dt = Math.min(80,now-last)/1000;
    last = now;
    ctx.clearRect(0,0,width,height);
    for(const c of columns){
      c.y += c.speed*dt;
      if(c.y>height) c.y = -c.length-Math.random()*120;
      ctx.drawImage(c.strip,c.x,c.y,cell,c.length);
    }
  }
  const stage = document.querySelector('#poem3Stage');
  function sync(){
    const generation = stage?.querySelector('.poem3-generation.is-generating');
    const enabled = root.dataset.homeRain==='true' && !reduce.matches &&
      root.dataset.motion!=='reduced' && (generation || thread.querySelector('.new-chat-home'));
    if(!enabled || document.hidden || setup.classList.contains('show')){
      cancelAnimationFrame(frame); frame=0;
      if(!enabled && canvas.isConnected){
        canvas.remove(); columns=[]; canvas.width=0; width=undefined;
      }
      return;
    }
    const host = generation || main;
    if(canvas.parentNode !== host) host.prepend(canvas);
    layout();
    if(!frame) frame=requestAnimationFrame(draw);
  }
  const observer = new MutationObserver(sync);
  if(stage) observer.observe(stage,{childList:true});
  observer.observe(thread,{childList:true});
  observer.observe(root,{attributeFilter:['data-motion','data-home-rain','data-theme']});
  observer.observe(setup,{attributeFilter:['class']});
  new ResizeObserver(layout).observe(canvas);
  document.addEventListener('visibilitychange',sync);
  reduce.addEventListener('change',sync);
  sync();
})();
