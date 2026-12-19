import {parseSignal} from './peer.js';

const controller=new URL('https://kumpenghan-code.github.io/rocket-racer-direct/');
const get=id=>document.getElementById('launcher-'+id);
const field=get('link');
const status=message=>{get('status').textContent=message;};

function requestedLink(){
 const pasted=field.value.trim();
 if(!pasted) return controller.href;
 let url;
 try {url=new URL(pasted);}
 catch {throw Error('Paste the full link from Hi Rokid.');}
 if(url.origin!==controller.origin || url.username || url.password) throw Error('Paste a Rocket Racer Direct link from Hi Rokid.');
 if(!url.hash && url.pathname===controller.pathname) return controller.href;
 if(!url.hash.startsWith('#pair=')) throw Error('Paste the full pairing link from Hi Rokid.');
 try {parseSignal(decodeURIComponent(url.hash.slice(6)),'offer');}
 catch {throw Error('This pairing link is incomplete. Copy it again from Hi Rokid.');}
 const destination=new URL(controller);
 if(url.searchParams.get('qr')==='2') destination.searchParams.set('qr','2');
 destination.hash=url.hash;
 return destination.href;
}

function useLink(action){
 return async()=>{
  try {await action(requestedLink());}
  catch(error) {status(error.message || 'Could not open the link.');}
 };
}

async function copyLink(url){
 try {
  if(navigator.clipboard?.writeText) {
   await navigator.clipboard.writeText(url);
   status('Copied. Paste the link into Safari.');
   return;
  }
 } catch { /* Use the selection fallback when clipboard access is blocked. */ }
 field.value=url;
 field.focus();
 field.setSelectionRange?.(0,field.value.length);
 field.select();
 let copied=false;
 try {copied=document.execCommand('copy');}
 catch { /* The selected URL can still be copied using the phone menu. */ }
 status(copied ? 'Copied. Paste the link into Safari.' : 'Touch and hold the link, tap Copy, then paste it into Safari.');
}

get('open').onclick=useLink(url=>location.assign(url));
get('copy').onclick=useLink(copyLink);
if(typeof navigator.share==='function'){
 get('share').hidden=false;
 get('share').onclick=useLink(async url=>{
  try {await navigator.share({title:'Rocket Racer Direct',url});}
  catch(error) {if(error.name!=='AbortError') await copyLink(url);}
 });
}
if(location.hash.startsWith('#pair=')){
 const options=new URLSearchParams(location.search);
 field.value=controller.href+(options.get('qr')==='2'?'?qr=2':'')+location.hash;
 history.replaceState(null,'',location.pathname+location.search);
 status('Pairing link ready. Open it or copy it into Safari.');
}
