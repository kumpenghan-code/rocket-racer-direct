const pairingService='https://rocket-racer-pairing.kumpenghan.chatgpt.site';

export async function postPairCode(action,data) {
 const controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),6500);
 try {
  const response=await fetch(pairingService+'/pair/'+action,{
   method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:controller.signal,
  });
  if(response.status===204) return null;
  const body=await response.json();
  if(!response.ok) {
   const error=Error(body.error || 'Pairing request failed.');
   error.status=response.status;
   throw error;
  }
  return body;
 } finally {clearTimeout(timeout);}
}
