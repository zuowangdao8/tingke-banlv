// Only extension pages import this module. The worker checks the session copy
// before starting a queue. Never put a secret in quizSettings or queue data.
const locked = fn => navigator.locks.request('quiz-credentials',fn);
const bytes = text => new TextEncoder().encode(text);

function record(mode,action) {
  return new Promise((resolve,reject)=>{
    const open = indexedDB.open('lesson-credentials',1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('keys',mode);
        tx.onabort = () => reject(tx.error);
        const request = action(tx.objectStore('keys'));
        tx.oncomplete = () => resolve(request.result);
      } catch (e) { reject(e); }
      finally { db.close(); }
    };
  });
}

// Keep the non-exportable key and ciphertext in extension IndexedDB. This
// prevents cleartext settings exports, not access by someone using the profile.
async function seal(url,key) {
  const cipher = await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:bytes(url)},cipher,bytes(key));
  return {url,cipher,iv,data};
}

export function loadKey(settings) {
  return locked(async ()=>{
    if (!settings?.url) return;
    const {quizKey} = await chrome.storage.session.get('quizKey');
    if (quizKey?.key && quizKey.url===settings.url) return quizKey;
    if (!settings.remember) return;
    const saved = await record('readonly',store=>store.get('current'));
    if (!saved || saved.url!==settings.url) return;
    const {url,iv,cipher,data} = saved;
    const plain = await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:bytes(url)},cipher,data);
    const restored = {url,key:new TextDecoder().decode(plain),remember:true};
    await chrome.storage.session.set({quizKey:restored});
    return restored;
  });
}

export function saveKey({url,model,provider,key},remember) {
  return locked(async ()=>{
    const settings = {url:url.href,model,provider,remember};
    const sealed = remember ? await seal(url.href,key) : null;
    await record('readwrite',store=>sealed ? store.put(sealed,'current') : store.delete('current'));
    await chrome.storage.session.remove('quizKey');
    await chrome.storage.local.set({quizSettings:settings,quizMode:'ai'});
    const quizKey = {url:url.href,key,remember};
    await chrome.storage.session.set({quizKey});
    return quizKey;
  });
}

export function forgetKey() {
  return locked(async ()=>{
    await chrome.storage.session.remove('quizKey');
    await record('readwrite',store=>store.delete('current'));
    const {quizSettings} = await chrome.storage.local.get('quizSettings');
    if (quizSettings?.remember)
      await chrome.storage.local.set({quizSettings:{...quizSettings,remember:false}});
  });
}
