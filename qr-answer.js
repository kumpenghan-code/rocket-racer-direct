import {qrDeflate} from './qr-deflate.js';
import {newPairId,pairingSignal,parseSignal} from './peer.js';

const qrAlphabet='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const qrPartSize=224;
const qrMaxParts=16;
const qrMaxAnswerSize=2300;

function encodeQrBytes(bytes){
 let result='';
 for(let i=0;i<bytes.length;i+=2){
  const paired=i+1<bytes.length;
  const value=paired ? bytes[i]*256+bytes[i+1] : bytes[i];
  result+=qrAlphabet[value%45]+qrAlphabet[Math.floor(value/45)%45];
  if(paired) result+=qrAlphabet[Math.floor(value/2025)];
 }
 return result;
}

function decodeQrBytes(text){
 if(text.length%3===1) throw Error('Pairing QR is incomplete.');
 const bytes=new Uint8Array(Math.floor(text.length*2/3));
 for(let i=0,j=0;i<text.length;i+=3){
  const a=qrAlphabet.indexOf(text[i]), b=qrAlphabet.indexOf(text[i+1]);
  if(a<0 || b<0) throw Error('Pairing QR is invalid.');
  const last=i+2===text.length;
  const c=last ? 0 : qrAlphabet.indexOf(text[i+2]);
  const value=a+b*45+c*2025;
  if(c<0 || value>(last ? 255 : 65535)) throw Error('Pairing QR is invalid.');
  if(!last) bytes[j++]=value>>8;
  bytes[j++]=value&255;
 }
 return bytes;
}

export function makeAnswerCodes(id,answer){
 const original=new TextEncoder().encode(pairingSignal(id,answer));
 if(original.length>qrMaxAnswerSize) throw Error('The Wi-Fi pairing answer is too large.');
 const compressed=qrDeflate.deflateSync(original);
 const wrapped=new Uint8Array(compressed.length+2);
 wrapped[0]=original.length>>8;
 wrapped[1]=original.length&255;
 wrapped.set(compressed,2);
 const payload=encodeQrBytes(wrapped);
 const count=Math.ceil(payload.length/qrPartSize);
 if(count>qrMaxParts) throw Error('The Wi-Fi pairing answer is too large.');
 const group=newPairId().slice(0,6).toUpperCase();
 const width=Math.ceil(payload.length/count);
 return Array.from({length:count},(_,index)=>
  ['RR2',id.toUpperCase(),group,index+1,count,payload.slice(index*width,(index+1)*width)].join('/'));
}

export function readAnswerCode(text,id,previous){
 if(typeof text!=='string') throw Error('Pairing QR is invalid.');
 if(!text.startsWith('RR2/')) return {description:parseSignal(text,'answer',id).description};
 if(text.length>qrPartSize+48) throw Error('Pairing QR is too large.');
 const parts=/^RR2\/([A-F0-9]{24})\/([A-F0-9]{6})\/([0-9]{1,2})\/([0-9]{1,2})\/([0-9A-Z $%*+./:-]+)$/.exec(text);
 if(!parts || parts[1]!==id.toUpperCase()) throw Error('This QR belongs to a different pairing link.');
 const group=parts[2], index=Number(parts[3])-1, count=Number(parts[4]), chunk=parts[5];
 if(count<1 || count>qrMaxParts || index<0 || index>=count || chunk.length>qrPartSize) {
  throw Error('Pairing QR is invalid.');
 }
 const chunks=previous?.group===group && previous.chunks.length===count
  ? previous.chunks.slice() : Array(count).fill(null);
 chunks[index]=chunk;
 const next=chunks.indexOf(null);
 if(next!==-1) return {assembly:{group,chunks},received:index+1,next:next+1,count};

 const bytes=decodeQrBytes(chunks.join(''));
 const size=(bytes[0]<<8)|bytes[1];
 if(size<1 || size>qrMaxAnswerSize) throw Error('Pairing QR is invalid.');
 const inflated=qrDeflate.inflateSync(bytes.subarray(2),{out:new Uint8Array(size+1)});
 if(inflated.length!==size) throw Error('Pairing QR is incomplete.');
 return {description:parseSignal(new TextDecoder().decode(inflated),'answer',id).description};
}
