export const channelName = 'rocket-racer-steering-v1';
export const pairingLifetime = 5 * 60_000;
export const inputLifetime = 350;
export const steeringInterval = 34;
const maxSignalLength = 2300;

export function newPairId() {
 return Array.from(crypto.getRandomValues(new Uint8Array(12)), byte=>byte.toString(16).padStart(2,'0')).join('');
}

export function parseSignal(raw, type, expectedId) {
 if (typeof raw !== 'string' || raw.length > maxSignalLength) throw Error('Pairing code is too large or invalid.');
 const parts = /^RR1\|(offer|answer)\|([a-f0-9]{24})\|([\s\S]+)$/.exec(raw);
 if (!parts || parts[1]!==type || (expectedId && parts[2]!==expectedId)) throw Error('This code does not match the current pairing.');
 const sdp=parts[3];
 const media=sdp.match(/^m=.*$/gm);
 if (!sdp.startsWith('v=0') || media?.length!==1 || !media[0].startsWith('m=application ') || !/^a=candidate:/m.test(sdp)) {
  throw Error('The code has no usable Wi-Fi data connection.');
 }
 return {id:parts[2], description:{type,sdp}};
}

export function pairingSignal(id, description) {
 const raw=['RR1',description.type,id,description.sdp].join('|');
 parseSignal(raw,description.type,id);
 return raw;
}

export async function gatherDescription(peer, description, timeout=9000) {
 await peer.setLocalDescription(description);
 if (peer.iceGatheringState!=='complete') {
  await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{
    peer.removeEventListener('icegatheringstatechange',check);
    reject(Error('Wi-Fi address gathering timed out. Reconnect to Wi-Fi and retry.'));
   },timeout);
   function check() {
    if (peer.iceGatheringState!=='complete' && peer.signalingState!=='closed') return;
    clearTimeout(timer);
    peer.removeEventListener('icegatheringstatechange',check);
    if(peer.signalingState==='closed') reject(Error('Pairing closed.'));
    else resolve();
   }
   peer.addEventListener('icegatheringstatechange',check);
   check();
  });
 }
 return {type:peer.localDescription.type,sdp:peer.localDescription.sdp};
}

export function acceptSteering(message, lastSequence) {
 if (typeof message!=='string' || message.length>80) return null;
 const match=/^S:([0-9]{1,10}):(-?[0-9]{1,4})(?::([0-3]))?$/.exec(message);
 if (!match) return null;
 const sequence=Number(match[1]), value=Number(match[2]);
 if(sequence<=lastSequence || Math.abs(value)>1000) return null;
 const input={sequence,steer:value/1000};
 if(match[3]===undefined) return input;
 const buttons=Number(match[3]);
 return {...input,boost:Boolean(buttons&1),drift:Boolean(buttons&2)};
}

export function tiltReading(beta,gamma,angle) {
 if(!Number.isFinite(beta) || !Number.isFinite(gamma)) return null;
 const radians=angle*Math.PI/180;
 return gamma*Math.cos(radians)+beta*Math.sin(radians);
}
