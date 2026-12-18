(() => {
  "use strict";
  const endpoint = SUPABASE_URL + '/functions/v1/club-push';
  const key = 'iphoneclub_push_device_v1';
  const browserReady = () => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  async function request(action,data={},admin=false) {
    const headers = {'Content-Type':'application/json','apikey':SUPABASE_PUBLISHABLE_KEY};
    if(admin) headers.Authorization='Bearer '+await getAccessToken();
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),action==='send'?140000:15000);
    let response;
    try {response=await fetch(endpoint,{method:'POST',headers,body:JSON.stringify({action,...data}),cache:'no-store',signal:controller.signal});}
    finally {clearTimeout(timer);}
    const result=await response.json().catch(()=>({}));
    if(!response.ok) throw new Error(result.error || (response.status===404 ? 'El servicio de notificaciones aún no está instalado.' : 'No se pudo comunicar con el servicio ('+response.status+').'));
    return result;
  }
  function deviceToken(create=false) {
    let token=localStorage.getItem(key);
    if(!token && create) {
      token=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
      localStorage.setItem(key,token);
    }
    return token;
  }
  function publicKey(value){
    const s=value.replace(/-/g,'+').replace(/_/g,'/');
    return Uint8Array.from(atob(s.padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0));
  }
  async function existingSubscription() {
    if(!browserReady()) return null;
    const registration=await navigator.serviceWorker.getRegistration('/');
    if(!registration || !registration.active?.scriptURL.endsWith('/club-push-sw.js')) return null;
    return registration.pushManager.getSubscription();
  }
  // Request notification permission only from an actual button tap.
  // Give the visitor a week before showing a dismissed offer again; the permanent card remains.
  function setupOffer({ios=false,enable=null,status=null}={}){
    const offer=document.getElementById('clubPushOffer');
    if(!offer||typeof offer.showModal!=='function')return;
    const el=id=>document.getElementById(id);
    const snoozeKey='iphoneclub_push_offer_until_v2';
    try{if(Number(localStorage.getItem(snoozeKey)||0)>Date.now())return;}catch{}
    const primary=el('cpOfferEnable'),feedback=el('cpOfferStatus');
    let clicked=false,observer=null;
    function remember(){try{localStorage.setItem(snoozeKey,String(Date.now()+7*86400000));}catch{}}
    function close(){remember();if(offer.open)offer.close();}
    el('cpOfferClose').addEventListener('click',close);
    el('cpOfferLater').addEventListener('click',close);
    offer.addEventListener('cancel',e=>{e.preventDefault();close();});
    offer.addEventListener('close',()=>observer?.disconnect());
    if(ios){
      el('cpOfferTitle').textContent='Recibí avisos en tu iPhone';
      el('cpOfferText').textContent='Para recibir notificaciones en iPhone o iPad (iOS 16.4 o superior), agregá la web a inicio. No necesitás App Store.';
      el('cpOfferSteps').hidden=false;
      primary.textContent='Entendido';
      primary.addEventListener('click',close);
    }else{
      primary.addEventListener('click',()=>{
        if(enable.disabled||enable.hidden)return;
        clicked=true;feedback.hidden=false;
        feedback.textContent='Preparando la autorización…';
        enable.click();
      });
      observer=new MutationObserver(()=>{
        if(!clicked)return;
        primary.disabled=enable.disabled;
        primary.hidden=enable.hidden;
        feedback.textContent=status.textContent;
        if(status.textContent.startsWith('¡Listo!')){
          primary.hidden=true;
          el('cpOfferTitle').textContent='¡Notificaciones activadas!';
          el('cpOfferLater').textContent='Listo';
        }else if(enable.hidden){
          el('cpOfferLater').textContent='Cerrar';
        }else if(!enable.disabled){
          primary.textContent=enable.textContent;
        }
      });
      observer.observe(status,{childList:true,characterData:true,subtree:true});
      observer.observe(enable,{attributes:true,childList:true,subtree:true});
    }
    let attempts=0;
    function present(){
      if(!ios&&(enable.hidden||Notification.permission==='denied')){observer?.disconnect();return;}
      if(document.body.classList.contains('loading')||!document.getElementById('storePage')?.classList.contains('active')||document.querySelector('dialog[open],#filterSheetOverlay.open,.modal-overlay.open')){
        if(++attempts<15)setTimeout(present,1000);
        else observer?.disconnect();
        return;
      }
      try{offer.showModal();}catch{observer?.disconnect();}
    }
    setTimeout(present,2200);
  }
  async function setupStore() {
    const card=document.getElementById('clubPushCard');
    if(!card) return;
    const enable=document.getElementById('cpEnable'), stop=document.getElementById('cpStop'), status=document.getElementById('cpStatus');
    let reg=null, server=null, current=null, busy=false;
    function message(text){status.textContent=text;}
    function setBusy(value){busy=value;enable.disabled=value||!server?.ready||!reg;stop.disabled=value;}
    try { current=await existingSubscription(); } catch {}
    try { server=await request('status'); } catch {}
    // Keep public storefront unchanged until backend is activated; opted-in users retain opt-out.
    if(!server?.ready && !current) return;
    card.hidden=false;
    if(appleMobile && !standalone()){
      enable.hidden=true;stop.hidden=true;
      message('En iPhone o iPad (iOS 16.4+): abrí la página en Safari, tocá Compartir → Agregar a pantalla de inicio. Después abrí el icono de iPhone Club y activá los avisos.');
      if(server?.ready)setupOffer({ios:true});
      return;
    }
    if(!browserReady()){
      enable.hidden=true;message('Este navegador no admite notificaciones web. Probá desde un navegador compatible.');
      return;
    }
    try {
      const old=await navigator.serviceWorker.getRegistration('/');
      if(old && ![old.active,old.waiting,old.installing].filter(Boolean).every(w=>w.scriptURL.endsWith('/club-push-sw.js'))) throw new Error('Hay otro servicio web instalado.');
      reg=await navigator.serviceWorker.register('/club-push-sw.js',{scope:'/'});
      reg=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(new Error('No se pudo preparar el dispositivo.')),12000))]);
      current=await reg.pushManager.getSubscription();
    }catch(e){message(e.message);setBusy(false);return;}
    function render(){
      const permission=Notification.permission;
      stop.hidden=!current;
      enable.hidden=permission==='denied';
      enable.textContent=current?'Verificar suscripción':'Activar notificaciones';
      if(permission==='denied') message('Los avisos están bloqueados. Podés habilitarlos en los ajustes del navegador o desactivar esta suscripción.');
      else if(current) message('Este dispositivo tiene una suscripción. Podés verificarla o desactivarla.');
      else if(!server?.ready) message('El servicio no está disponible temporalmente.');
      else message('Activá los avisos para recibir promociones y nuevos ingresos. Podés desactivarlos cuando quieras.');
      setBusy(false);
    }
    render();
    if(server?.ready&&!current&&Notification.permission!=='denied')setupOffer({enable,status});
    enable.addEventListener('click',async()=>{
      if(busy||!server?.ready||!reg)return;
      setBusy(true);
      let created=false;
      try{
        // Must be triggered directly by the user's tap, particularly on iOS.
        const permission=await Notification.requestPermission();
        if(permission!=='granted'){render();return;}
        if(current && !deviceToken()){await current.unsubscribe();current=null;}
        const token=deviceToken(true);
        const wanted=publicKey(server.publicKey);
        if(current?.options?.applicationServerKey){
          const before=new Uint8Array(current.options.applicationServerKey);
          if(before.length!==wanted.length||before.some((b,i)=>b!==wanted[i])){await current.unsubscribe();current=null;}
        }
        if(!current){current=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:wanted});created=true;}
        await request('subscribe',{subscription:current.toJSON(),token});
        render();message('¡Listo! Ya podés recibir notificaciones de iPhone Club.');
      }catch(e){
        if(created&&current){try{await current.unsubscribe();current=null;}catch{}}
        render();message('No se pudo activar: '+e.message);
      }
    });
    stop.addEventListener('click',async()=>{
      if(busy||!current)return;
      setBusy(true);
      try{
        const token=deviceToken(), old=current.endpoint;
        const removed=await current.unsubscribe();
        current=await reg.pushManager.getSubscription();
        if(!removed&&current)throw new Error('No se pudo desactivar en este navegador.');
        if(token)try{await request('unsubscribe',{endpoint:old,token});}catch{}
        localStorage.removeItem(key);
        render();message('Notificaciones desactivadas en este dispositivo.');
      }catch(e){render();message(e.message);}
    });
  }
  function setupAdmin(){
    const dialog=document.getElementById('clubPushAdmin');
    if(!dialog)return;
    const el=s=>document.getElementById(s);
    const form=el('cpaForm'), init=el('cpaInit'), send=el('cpaSend'), test=el('cpaTest');
    let dashboard=null,busy=false;
    function status(text,err=false){el('cpaStatus').textContent=text;el('cpaStatus').dataset.error=String(err);}
    function preview(){el('cpaPreviewTitle').textContent=el('cpaTitle').value.trim()||'Tu título';el('cpaPreviewBody').textContent=el('cpaBody').value.trim()||'Tu mensaje aparecerá acá.';}
    function controls(){
      init.hidden=!dashboard||dashboard.ready;
      init.disabled=busy;
      form.hidden=!dashboard?.ready;
      send.disabled=busy||!dashboard?.ready||!dashboard.count||dashboard.count>dashboard.maxTargets;
      test.disabled=busy||!dashboard?.ready;
      el('cpaRefresh').disabled=busy;
      el('cpaClose').disabled=busy;
    }
    async function refresh(keepStatus=false){
      if(!keepStatus)status('Consultando dispositivos e historial…');
      try{
        dashboard=await request('dashboard',{},true);
        el('cpaCount').textContent=String(dashboard.count);
        el('cpaHistory').replaceChildren();
        if(!dashboard.history?.length){
          const li=document.createElement('li');li.textContent='Todavía no se registraron envíos.';el('cpaHistory').append(li);
        }else for(const row of dashboard.history){
          const li=document.createElement('li'), title=document.createElement('strong'), meta=document.createElement('small');
          title.textContent=row.title;
          meta.textContent=new Date(row.created_at).toLocaleString('es-AR')+' · '+(row.audience==='test'?'Prueba':'Todos')+' · '+(row.status==='finished'?'Finalizado':'Incompleto / en proceso')+' · Aceptados: '+row.accepted+' de '+row.targets+' · Fallidos: '+row.failed+' · Vencidos: '+row.expired;
          li.append(title,meta);el('cpaHistory').append(li);
        }
        if(!keepStatus)status(dashboard.ready?(dashboard.count>dashboard.maxTargets?'Se superó el límite de '+dashboard.maxTargets+' dispositivos por difusión. Contactá al desarrollador.':'Servicio activo. Los avisos se envían solo a dispositivos suscritos.'):'Inicializá el servicio una sola vez.');
      }catch(e){dashboard=null;el('cpaCount').textContent='—';status(e.message,true);}
      controls();
    }
    el('cpaOpen').addEventListener('click',()=>{dialog.showModal();refresh();});
    el('cpaClose').addEventListener('click',()=>{if(!busy)dialog.close();});
    dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
    el('cpaRefresh').addEventListener('click',()=>refresh());
    init.addEventListener('click',async()=>{
      if(busy)return;busy=true;controls();status('Activando servicio…');
      try{await request('initialize',{},true);status('Servicio activado.');await refresh(true);}
      catch(e){status(e.message,true);}finally{busy=false;controls();}
    });
    el('cpaTitle').addEventListener('input',preview);el('cpaBody').addEventListener('input',preview);preview();
    async function broadcast(audience){
      if(busy||!dashboard?.ready||!form.reportValidity())return;
      const title=el('cpaTitle').value.trim(),body=el('cpaBody').value.trim(),destination=el('cpaDestination').value;
      if(!title||!body){status('Completá título y mensaje.',true);return;}
      let extra={};
      if(audience==='test'){
        const sub=await existingSubscription(),token=deviceToken();
        if(!sub||!token){status('Abrí la tienda y activá las notificaciones en este dispositivo antes de enviar una prueba.',true);return;}
        extra={endpoint:sub.endpoint,token};
      }else{
        if(!dashboard.count||dashboard.count>dashboard.maxTargets)return;
        if(!confirm('¿Enviar esta notificación a los '+dashboard.count+' dispositivos que aceptaron recibir avisos?'))return;
      }
      busy=true;controls();status('Enviando. No cierres esta ventana…');
      try{
        const data=await request('send',{id:crypto.randomUUID(),audience,title,body,destination,...extra},true);
        status(data.status==='finished'?'Aceptados por servicio push: '+data.accepted+' de '+data.targets+'. Fallidos: '+data.failed+'. Vencidos: '+data.expired+'. No implica que todos se hayan mostrado.':'Operación incompleta. Revisá el historial antes de intentar de nuevo.',data.status!=='finished'||data.accepted===0);
        await refresh(true);
      }catch(e){status(e.message+' Revisá el historial antes de reintentar.',true);await refresh(true);}
      finally{busy=false;controls();}
    }
    form.addEventListener('submit',e=>{e.preventDefault();broadcast('all').catch(e=>status(e.message,true));});
    test.addEventListener('click',()=>broadcast('test').catch(e=>status(e.message,true)));
    controls();
  }
  setupStore().catch(e=>console.warn('Club Push:',e.message));
  setupAdmin();
})();
