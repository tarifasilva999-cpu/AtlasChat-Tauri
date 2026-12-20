(() => {
  'use strict';
  const {validPoint,metric,hoursInfo,https,read,token}=window.AtlasPlaces;
  const viewState=new WeakMap(), views=new WeakMap();
  let ask=()=>{};
  const compact=matchMedia('(max-width:760px), (pointer:coarse)');
  const reduced=()=>document.documentElement.dataset.reduceMotion==='true'||matchMedia('(prefers-reduced-motion: reduce)').matches;
  const easing='cubic-bezier(.22,.82,.22,1)';
  function motion(node,from,to={opacity:1,transform:'none'},duration=280){
    if(reduced()||!node?.animate)return;
    node.getAnimations().forEach(a=>a.cancel());
    return node.animate([from,to],{duration,easing});
  }
  const paths={
    back:'M15 5l-7 7 7 7',next:'M9 5l7 7-7 7',close:'M6 6l12 12M6 18L18 6',
    expand:'M4 10V4h6M14 4h6v6M4 14v6h6M14 20h6v-6',
    pin:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1116 0M15 10a3 3 0 11-6 0 3 3 0 116 0',
    route:'M12 2l10 10-10 10L2 12zM9 15v-4h7m-3-3 3 3-3 3',
    globe:'M22 12a10 10 0 11-20 0 10 10 0 1120 0M2 12h20M12 2c6 5 6 15 0 20-6-5-6-15 0-20',
    clock:'M22 12a10 10 0 11-20 0 10 10 0 1120 0M12 6v6l4 2',
    call:'M4 3h4l2 5-3 2q2 5 7 7l2-3 5 2v4q0 2-4 1A19 19 0 013 7q-1-4 1-4',
    copy:'M9 9h11v12H9zM5 16H3V3h11v2',ask:'M8 5l-5 5 5 5M3 10h11q7 0 7 8',
    check:'M4 12l5 5L20 6',focus:'M20 12a8 8 0 11-16 0 8 8 0 1116 0M12 1v5m0 12v5M1 12h5m12 0h5'
  };
  function el(tag,cls,text){
    const node=document.createElement(tag);
    if(cls)node.className=cls;
    if(text)node.textContent=text;
    return node;
  }
  function icon(name){
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    const path=document.createElementNS(svg.namespaceURI,'path');
    path.setAttribute('d',paths[name]);svg.append(path);return svg;
  }
  function button(label,fn,glyph,cls=''){
    const b=el('button',cls);b.type='button';b.onclick=fn;
    if(glyph){b.append(icon(glyph));b.title=label;b.setAttribute('aria-label',label);}
    else b.textContent=label;
    return b;
  }
  function link(label,href,cls=''){
    const a=el('a',cls,label);a.href=href;a.target='_blank';a.rel='noopener noreferrer';return a;
  }
  function title(p){return [p.rating>0&&p.rating<=5?'★ '+Number(p.rating).toFixed(1):'',p.category,p.price,Number.isFinite(p.distance)?metric(p.distance)+' away':''].filter(Boolean).join(' · ');}
  function summary(p){
    const body=el('span','am-copy');
    body.append(el('strong','',p.name),el('span','am-meta',title(p)),el('span','am-address',p.address));
    const hours=hoursInfo(p);
    if(hours.open!==null)body.append(el('span',hours.open?'am-open':'am-closed',hours.label));
    return body;
  }
  function directions(p){
    const a=link('Directions','https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent(p.lat+','+p.lon),'am-primary');
    a.prepend(icon('route'));return a;
  }
  function actions(p,full=false){
    const row=el('div','am-actions');
    row.append(directions(p));
    if(https(p.website))row.append(link('Website',https(p.website)));
    if(https(p.reservation))row.append(link('Reserve',https(p.reservation)));
    const number=String(p.phone||'').replace(/[^\d+]/g,'');
    if(/^\+?\d{5,16}$/.test(number)){
      if(window.androidBack)row.append(link('Call','tel:'+number));
      else if(full)row.append(button('Copy phone',async e=>{
        const b=e.currentTarget;
        try{await navigator.clipboard.writeText(p.phone);b.textContent='Copied';}catch{b.textContent=p.phone;}
      }));
    }
    return row;
  }
  const photos=new WeakMap();
  function imageFor(p) {
    if(!photos.has(p))photos.set(p,(async()=>{
      if(https(p.image)&&new URL(p.image).hostname.endsWith('.mapbox.com'))return {src:p.image,credit:p.credit||'Mapbox'};
      const wiki=String(p.wiki||'').match(/^([a-z-]{2,12}):(.+)$/);
      const commons=String(p.commons||'').match(/^File:(.+)$/i);
      if(!wiki&&!commons)return null;
      const base='https://'+(commons?'commons.wikimedia.org':wiki[1]+'.wikipedia.org');
      const name=commons?'File:'+commons[1]:wiki[2];
      const params=new URLSearchParams({action:'query',origin:'*',format:'json',formatversion:'2',titles:name,
        ...(commons?{prop:'imageinfo',iiprop:'url',iiurlwidth:'640'}:{prop:'pageimages|extracts',pithumbsize:'640',pilicense:'free',exintro:'1',explaintext:'1',exsentences:'2'})});
      const data=await read(base+'/w/api.php?'+params,new AbortController().signal,4500);
      const page=data.query?.pages?.[0];
      const src=https(page?.thumbnail?.source||page?.imageinfo?.[0]?.thumburl);
      const file=commons?name:'File:'+page?.pageimage;
      return {src:src.startsWith('https://upload.wikimedia.org/')?src:'',credit:'Wikimedia Commons',url:'https://commons.wikimedia.org/wiki/'+encodeURIComponent(file),
        article:wiki&&!commons?base+'/wiki/'+encodeURIComponent(name):'',description:page?.extract?.slice(0,420)};
    })().catch(()=>null));
    return photos.get(p);
  }
  function photo(p,hero=false){
    const frame=el('span',hero?'am-hero':'am-thumb');
    frame.hidden=true;
    imageFor(p).then(data=>{
      if(!data?.src)return;
      const img=el('img');img.alt=p.name;img.referrerPolicy='no-referrer';
      img.onload=()=>{frame.hidden=false;};img.src=data.src;
      frame.append(img);
      if(hero)frame.append(data.url?link(data.credit,data.url):el('small','',data.credit));
    });
    return frame;
  }
  function moreInfo(p){
    const slot=el('div','am-more');
    const question=p.name+' '+(p.address||'')+' hours website reviews';
    const search=button('Find more details online',async()=>{
      search.disabled=true;
      search.textContent='Searching the web…';
      const id=crypto.randomUUID();
      const result=await window.AtlasWebSearch.lookup({query:question,explicit:true},id);
      if(!slot.isConnected)return;
      search.disabled=false;
      search.textContent='Try again';
      if(!result?.sources?.length){
        slot.replaceChildren(el('small','',result?.notice||'No additional details found.'),search);
        return;
      }
      slot.replaceChildren(el('h3','','From the web'));
      for(const source of result.sources.slice(0,3)){
        const article=el('div','am-web');
        article.append(link(source.title,source.url),el('small','',new URL(source.url).hostname));
        if(source.excerpt)article.append(el('div','',source.excerpt));
        slot.append(article);
      }
    });
    slot.append(search);
    return slot;
  }
  function detail(p,map,close){
    const panel=el('section','am-panel');
    const handle=button('Dismiss place details',close,null,'am-handle');
    handle.replaceChildren(el('span'));handle.setAttribute('aria-label','Dismiss place details');
    panel.append(handle);
    handle.onpointerdown=e=>{
      if(!e.isPrimary)return;
      handle.setPointerCapture(e.pointerId);
      const start=e.clientY;
      handle.onpointermove=move=>{
        panel.style.transform='translateY('+Math.max(0,move.clientY-start)+'px)';
      };
      handle.onpointerup=handle.onpointercancel=end=>{
        handle.onpointermove=handle.onpointerup=handle.onpointercancel=null;
        const transform=panel.style.transform;
        panel.style.transform='';
        if(end.type==='pointerup'&&end.clientY-start>68)close();
        else if(transform)motion(panel,{transform});
      };
    };
    const copy=el('div','am-info');
    copy.append(el('h2','',p.name),el('div','am-meta',title(p)),actions(p,true));
    const hours=hoursInfo(p);
    if(hours.label){
      const times=el('details','am-hours'),head=el('summary',hours.open===true?'am-open':hours.open===false?'am-closed':'');
      head.append(icon('clock'),hours.label);times.append(head);
      for(const row of hours.rows)times.append(el('div','',row));
      copy.append(times);
    }
    for(const [glyph,value] of [['pin',p.address],['call',p.phone]]){
      if(!value)continue;
      const row=el('div','am-line');
      const control=button('Copy '+(glyph==='pin'?'address':'phone number'),async()=>{
        try{await navigator.clipboard.writeText(value);control.replaceChildren(icon('check'));}catch{window.getSelection()?.selectAllChildren(row.children[1]);}
      },'copy');
      row.append(icon(glyph),el('span','',value),control);copy.append(row);
    }
    const extras=[p.cuisine,p.fee==='no'?'Free admission':p.fee==='yes'?'Admission fee':'',
      p.access==='yes'?'Wheelchair accessible':p.access==='limited'?'Limited wheelchair access':p.access==='no'?'No wheelchair access':'',p.takeout?'Takeout':''].filter(Boolean);
    if(extras.length)copy.append(el('div','am-facts',extras.join(' · ')));
    const about=el('div','am-about',p.description);
    if(!p.description)imageFor(p).then(d=>{
      if(d?.description&&d.article)about.append(d.description,' ',link('Wikipedia',d.article));
    });
    copy.append(about);
    if(Array.isArray(p.reviews)&&p.reviews.length){
      copy.append(el('h3','','What people say'));
      for(const r of p.reviews.slice(0,3))copy.append(el('div','am-review',r.text),el('small','',r.author||'Mapbox'));
    }
    const footer=el('div','am-footer');
    footer.append(https(p.url)?link('OpenStreetMap ↗',https(p.url)):link('Mapbox ↗','https://www.mapbox.com/about/maps'),
      button('Ask about this place',()=>{close();ask('/search '+p.name+(p.address?', '+p.address:'')+' ');},null,'am-follow'));
    copy.append(moreInfo(p),footer);
    panel.append(photo(p,true),copy);
    return panel;
  }
  function credits(mb){
    const bar=el('div','am-credits');
    if(mb){
      const logo=link('','https://www.mapbox.com/','mapboxgl-ctrl-logo');logo.setAttribute('aria-label','Mapbox');
      bar.append(logo,link('© Mapbox','https://www.mapbox.com/about/maps/'));
    }
    bar.append(link('© OpenStreetMap contributors','https://www.openstreetmap.org/copyright'));
    if(mb)bar.append(link('Improve this map','https://www.mapbox.com/map-feedback/'));
    return bar;
  }
  function render(container,map){
    if(!Array.isArray(map.items))return;
    // The chat redraws on completion, model changes and navigation. Keep the
    // active map and detail sheet intact when a streaming reply is committed.
    const previous=views.get(map);
    if(previous){container.append(previous);return;}
    const items=map.items.filter(p=>validPoint(p)&&typeof p.name==='string').slice(0,8);
    if(!items.length)return;
    const mb=map.provider==='mapbox';
    const state=viewState.get(map)||{index:0,list:false};
    viewState.set(map,state);
    const root=el('section','atlas-map'),stage=el('div','am-stage'),canvas=el('div','am-canvas');
    canvas.classList.toggle('am-box',mb);
    root.setAttribute('aria-label','Places · '+map.label);
    canvas.setAttribute('aria-label','Interactive map of '+map.label);
    const controls=el('div','am-controls'),switcher=el('div','am-toggle');
    const card=el('div','am-card'),rows=el('div','am-list'),tray=el('div','am-tray');
    let leaflet,tiles,markers=[],dialog,observer,closing=false;
    const listButton=button('List',()=>setList(true)),mapButton=button('Map',()=>setList(false));
    switcher.append(listButton,mapButton);
    controls.append(switcher,button('Expand map',expand,'expand','am-expand'));
    const caption=el('div','am-caption');
    caption.append(icon('pin'),el('span','',map.label),el('small','',items.length+' '+(items.length===1?'place':'places')));
    stage.append(canvas,controls,rows,card);
    tray.append(stage,credits(mb));
    root.append(caption,tray);
    if(map.note)root.append(el('div','am-note',map.note));
    if(items.some(p=>Number.isFinite(p.distance)))root.append(el('small','am-distance','Straight-line distances · '+(map.device?'from your search area':'from the selected area')));
    container.append(root);
    views.set(map,root);
    motion(root,{opacity:0,transform:'translateY(10px)'});
    function fit(){
      if(!leaflet||!canvas.clientWidth)return;
      leaflet.invalidateSize({pan:false});
      const inset=!dialog&&card.offsetHeight?card.offsetHeight+24:24;
      leaflet.fitBounds(items.map(p=>[p.lat,p.lon]),{paddingTopLeft:[40,74],paddingBottomRight:[40,inset],maxZoom:16,animate:false});
    }
    function init(){
      if(leaflet||!canvas.clientWidth||!root.isConnected||state.list&&!dialog)return;
      if(!window.L){canvas.textContent='Map unavailable. Try List to explore places.';return;}
      if(mb&&!token()){canvas.textContent='Restore your Mapbox token to view the map.';return;}
      leaflet=L.map(canvas,{attributionControl:false,zoomControl:false,scrollWheelZoom:false,trackResize:false,minZoom:2,maxZoom:19,
        dragging:!!dialog||!compact.matches,fadeAnimation:!reduced(),zoomAnimation:!reduced(),markerZoomAnimation:!reduced()});
      L.control.zoom({position:'topleft'}).addTo(leaflet);
      const style=document.documentElement.dataset.theme==='light'?'streets-v12':'dark-v11';
      const url=mb?'https://api.mapbox.com/styles/v1/mapbox/'+style+'/tiles/512/{z}/{x}/{y}?access_token='+encodeURIComponent(token()):'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
      tiles=L.tileLayer(url,{...(mb?{tileSize:512,zoomOffset:-1}:{}),maxZoom:19,keepBuffer:1,updateWhenIdle:true});
      const error=el('div','am-tile-error','Map unavailable · List still works');
      error.hidden=true;stage.append(error);
      let loaded=false;
      tiles.on('tileerror',()=>{if(!loaded)error.hidden=false;}).on('tileload',()=>{loaded=true;error.hidden=true;});
      tiles.addTo(leaflet);
      markers=items.map((p,i)=>{
        const marker=L.marker([p.lat,p.lon],{title:p.name,icon:L.divIcon({className:'am-marker',html:'<span>'+(i+1)+'</span>',iconSize:[32,36],iconAnchor:[16,34]})});
        return marker.on('click',()=>select(i,true)).addTo(leaflet);
      });
      fit();highlight();
    }
    function highlight(){
      markers.forEach((marker,i)=>{
        marker.setZIndexOffset(i===state.index?1000:0);
        marker.getElement()?.classList.toggle('am-current',i===state.index);
      });
    }
    function select(index,pan=false){
      if(closing)return;
      const delta=index-state.index;
      const i=state.index=(index+items.length)%items.length;
      const p=items[i];
      highlight();
      if(pan&&leaflet&&canvas.clientWidth){
        const pt=leaflet.project([p.lat,p.lon]);
        leaflet.stop().panTo(leaflet.unproject(pt.add([0,dialog?0:card.offsetHeight/2])),{animate:!reduced(),duration:.32});
      }
      if(dialog){
        dialog.querySelector('.am-panel')?.remove();
        const panel=detail(p,map,dismiss);
        dialog.append(panel);
        swipe(panel);
        motion(panel,{opacity:.45,transform:delta?'translateX('+Math.sign(delta)*26+'px)':compact.matches?'translateY(65px)':'translateX(32px)'},undefined,340);
        dialog.querySelector('.am-counter').textContent=(i+1)+' / '+items.length;
      }
      const open=button('View details',expand,null,'am-preview');
      open.replaceChildren(photo(p),summary(p),icon('next'));
      const nav=el('div','am-nav');
      if(items.length>1)nav.append(button('Previous place',()=>select(i-1,true),'back'),el('span','',(i+1)+' / '+items.length),button('Next place',()=>select(i+1,true),'next'));
      const bar=actions(p);bar.append(nav);
      card.replaceChildren(open,bar);
      if(delta&&!dialog)motion(open,{opacity:.3,transform:'translateX('+Math.sign(delta)*20+'px)'});
      Array.from(rows.children).forEach((r,n)=>r.setAttribute('aria-pressed',String(i===n)));
    }
    function setList(list){
      const changed=state.list!==list;
      state.list=list;
      listButton.setAttribute('aria-pressed',String(list));
      mapButton.setAttribute('aria-pressed',String(!list));
      rows.hidden=!list;card.hidden=list;
      canvas.inert=list;
      stage.classList.toggle('am-show-list',list);
      if(list&&!rows.childElementCount){
        items.forEach((p,i)=>{
          const row=button('',()=>{select(i);expand();},null,'am-row');
          row.append(el('span','am-number',String(i+1)),summary(p),photo(p),icon('next'));
          rows.append(row);
        });
      }
      select(state.index);
      if(!list&&visible){init();fit();}
      if(changed){
        if(list)motion(rows,{opacity:0,transform:'translateY(16px)'});
        else {
          motion(canvas,{opacity:.35,transform:'scale(.98)'});
          motion(card,{opacity:.5,transform:'translateY(24px)'});
        }
      }
    }
    function dismiss(){
      if(!dialog||closing)return;
      closing=true;
      const panel=dialog.querySelector('.am-panel');
      motion(panel,{opacity:1,transform:'none'},{opacity:0,transform:compact.matches?'translateY(65px)':'translateX(30px)'},190);
      const exit=motion(dialog,{opacity:1,transform:'none'},{opacity:0,transform:'scale(.97)'},200);
      if(exit)exit.finished.catch(()=>{}).then(()=>dialog?.close());
      else dialog.close();
    }
    function expand(){
      if(dialog)return;
      const start=tray.getBoundingClientRect();
      root.style.height=root.offsetHeight+'px';
      dialog=el('dialog','atlas-map am-expanded');
      dialog.requestDismiss=dismiss;
      dialog.oncancel=e=>{e.preventDefault();dismiss();};
      dialog.setAttribute('aria-label','Place details');
      const tools=el('div','am-tools');
      if(items.length>1)tools.append(button('Previous place',()=>select(state.index-1,true),'back'),el('span','am-counter'),button('Next place',()=>select(state.index+1,true),'next'));
      else tools.append(el('span','am-counter'));
      tools.append(button('Close',dismiss,'close'));
      dialog.append(tray,tools);
      document.body.append(dialog);
      dialog.addEventListener('close',()=>{
        root.insertBefore(tray,caption.nextSibling);
        dialog.remove();dialog=null;closing=false;
        root.style.height='';
        if(compact.matches)leaflet?.dragging.disable();
        controls.hidden=false;
        setList(state.list);
        motion(tray,{opacity:.65,transform:'scale(.986)'});
      },{once:true});
      dialog.onclick=e=>{if(e.target===dialog)dismiss();};
      stage.classList.remove('am-show-list');
      canvas.inert=false;
      controls.hidden=card.hidden=rows.hidden=true;canvas.hidden=false;
      dialog.showModal();init();fit();select(state.index,true);
      leaflet?.dragging.enable();
      const end=tray.getBoundingClientRect();
      const dx=start.left+start.width/2-end.left-end.width/2;
      const dy=start.top+start.height/2-end.top-end.height/2;
      motion(tray,{opacity:.45,transform:'translate('+dx*.32+'px,'+dy*.32+'px) scale(.93)'},undefined,340);
      motion(tools,{opacity:0,transform:'translateY(-10px)'});
    }
    function swipe(node){
      let start;
      node.addEventListener('touchstart',e=>{start=e.touches.length===1&&!e.target.closest('.am-handle')?e.touches[0]:null;},{passive:true});
      node.addEventListener('touchcancel',()=>{start=null;},{passive:true});
      node.addEventListener('touchend',e=>{
        if(!start)return;
        const dx=e.changedTouches[0].clientX-start.clientX,dy=e.changedTouches[0].clientY-start.clientY;
        if(Math.abs(dx)>55&&Math.abs(dy)<35)select(state.index-Math.sign(dx),true);
        start=null;
      },{passive:true});
    }
    swipe(card);
    let visible=false;
    setList(state.list);
    observer=new IntersectionObserver(([entry])=>{
      visible=entry.isIntersecting;
      if(visible)init();
    });
    observer.observe(root);
    const resize=new ResizeObserver(()=>{
      if(canvas.clientWidth&&leaflet){
        fit();
        if(dialog||!compact.matches)leaflet.dragging.enable();else leaflet.dragging.disable();
      }
    });
    resize.observe(canvas);
    const cleanup=new MutationObserver(()=>{
      if(root.isConnected)return;
      views.delete(map);
      cleanup.disconnect();observer.disconnect();resize.disconnect();leaflet?.remove();
      if(dialog?.open)dialog.close();
    });
    cleanup.observe(document.getElementById('thread')||document.body,{childList:true,subtree:true});
  }
  window.AtlasMapView=Object.freeze({render,onAsk(fn){ask=fn;},back(){
    const dialog=document.querySelector('dialog.am-expanded[open]');
    if(!dialog)return false;
    dialog.requestDismiss();return true;
  }});
})();
