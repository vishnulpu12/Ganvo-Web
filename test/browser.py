"""Headless test with in-memory Firebase and function doubles. No live accounts or keys."""
import json
import os
import secrets
import subprocess
import sys
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

URL = sys.argv[1] if len(sys.argv)>1 else "http://localhost:8888/"
AUTH = """
export function getAuth(){return {}}
export function onAuthStateChanged(_,cb) {
  window.switchAccount = uid => cb(uid ? {
    uid, email:uid+'@example.test', getIdToken:async()=>uid
  } : null);
  window.switchAccount('ownerA');
}
export const signOut=()=>window.switchAccount(null);
export function signInWithEmailAndPassword(){}
export function createUserWithEmailAndPassword(){}
"""
STORE = """
export function getFirestore(){return {}}
export async function enableIndexedDbPersistence(){window.persistence=true}
export const doc=(_, ...path)=>path.join('/');
export const collection=doc;
export const increment=n=>n;
export function deleteDoc(){}
export function addDoc(){}
export function setDoc(){}
export function onSnapshot(path,cb){
  const send=()=>{
    if(path.endsWith('profile')) return cb({data:()=>({})});
    let rows=path.endsWith('products') && path.includes('ownerA')?
      [{name:'Milk',stock:3,price:25,unitsSold:4,category:'Dairy',emoji:'<b>test</b>'},
      {name:'Bread',stock:12,price:20,unitsSold:20,category:'Food'}]:[];
    const docs=rows.map((v,i)=>({id:'p'+i,data:()=>v}));
    cb({docs,forEach:f=>docs.forEach(f)});
  };
  if (window.ready) send();
  else (window.pending ??= []).push(send);
  return ()=>{};

}
export async function runTransaction(db,cb){
  window.writes=[];
  await cb({
    get:async()=>({data:()=>({stock:3,unitsSold:4,price:25})}),
    update:(path,v)=>writes.push([path,v]),
    set:(path,v)=>writes.push([path,v])
  });
}
"""
with tempfile.TemporaryDirectory() as temp, sync_playwright() as pw:
    if os.environ.get("CODEX_PROXY_CERT"):
        store=Path(temp)/'.pki/nssdb'
        store.mkdir(parents=True)
        subprocess.run(['certutil','-N','-d','sql:'+str(store),'--empty-password'],check=True)
        subprocess.run(['certutil','-A','-d','sql:'+str(store),'-n','Cloud proxy','-t','C,,','-i',os.environ['CODEX_PROXY_CERT']],check=True)
    browser=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH","/usr/bin/chromium"),env={**os.environ,"HOME":temp})
    page=browser.new_page()
    errors=[]
    page.on("pageerror",lambda exc:errors.append(str(exc)))
    page.on("pageerror", lambda exc:print(exc.stack))
    page.on("console", lambda msg:print(msg.text) if msg.type=="error" else None)
    page.set_default_timeout(6000)
    def sdk(route):
        script={"firebase-app.js":"export function initializeApp(){return {}}",
                "firebase-auth.js":AUTH,"firebase-firestore.js":STORE}[route.request.url.split("/")[-1]]
        route.fulfill(body=script,content_type='application/javascript',headers={'Access-Control-Allow-Origin':URL.rstrip('/')})
    page.route("https://www.gstatic.com/firebasejs/*/*.js",sdk)
    saved={}
    api_key=secrets.token_hex(20)
    def function(route):
        req=route.request
        uid=req.headers["authorization"].split()[1]
        data=req.post_data_json
        if "question" in data:
            assert data=={"question":"What should I restock?"} and saved[uid]==api_key
            return route.fulfill(json={"answer":"Check Milk. <b>restock</b>"})
        if data["action"]=="saveKey":
            saved[uid]=data["apiKey"]
        if data["action"]=="removeKey":
            saved.pop(uid)
        route.fulfill(json={"hasKey":uid in saved})
    page.route("**/.netlify/functions/ask-ai",function)
    page.goto(URL,wait_until='domcontentloaded')
    ui=page.locator
    expect(ui('#dashStats .skeleton').first).to_be_visible()
    page.evaluate("window.ready=true; pending.forEach(fn=>fn())")
    expect(ui('#productTable tbody tr')).to_have_count(2)
    assert page.evaluate("window.persistence")
    assert ui('#topList b').count()==0
    ui('[aria-label="Products"]').click()
    ui('#globalSearch').fill('low stock')
    expect(ui('#productTable tbody tr:visible')).to_have_count(0)
    ui('#globalSearch').fill('milk')
    expect(ui('#productTable tbody tr:visible')).to_have_count(1)
    ui('#clearSearch').click()
    expect(ui('#productTable tbody tr:visible')).to_have_count(2)
    ui('#productTable .sellbtn').first.click()
    for qty in ('0','1.5','4'):
        ui('#saleQty').fill(qty)
        expect(ui('#confirmSaleBtn')).to_be_disabled()
    ui('#saleQty').fill('2')
    expect(ui('#saleTotal')).to_have_text('₹50')
    ui('#confirmSaleBtn').click()
    expect(ui('#saleModal')).to_be_hidden()
    writes=page.evaluate("writes")
    assert writes[0]==['users/ownerA/products/p0',{'stock':1,'unitsSold':6}]
    assert writes[1][0].startswith('users/ownerA/salesDays/') and writes[1][1]['amount']==50
    ui('[aria-label="AI Assistant"]').click()
    expect(ui('#keyStatus')).to_have_text('Add your key to ask')
    ui('#keyButton').click()
    ui('#geminiKey').fill(api_key)
    ui('#saveKey').click()
    expect(ui('#keyModal')).to_be_hidden()
    expect(ui('#geminiKey')).to_have_value("")
    assert api_key not in page.evaluate("JSON.stringify([localStorage,sessionStorage])")
    ui('#chatInput').fill('What should I restock?')
    ui('#sendButton').click()
    expect(ui('.msg-bubble').last).to_have_text("Check Milk. <b>restock</b>")
    assert ui('.msg-bubble b').count()==0
    page.set_viewport_size({"width":390,"height":825})
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    ui('#keyButton').click()
    ui('#removeKey').click()
    expect(ui('#keyModal')).to_be_hidden()
    assert not saved
    page.evaluate("switchAccount('ownerB')")
    expect(ui('#productTable tbody tr')).to_have_count(0)
    expect(ui('.msg-bubble')).to_have_count(1)
    expect(ui('.compact-logout')).to_be_visible()
    ui('.compact-logout').click()
    expect(ui('#authScreen')).to_be_visible()
    assert not errors,errors
    print('PASS: loading, search, sale, key lifecycle, safe chat rendering, mobile and account switching')
    browser.close()
