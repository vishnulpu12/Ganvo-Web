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
export async function signInWithEmailAndPassword(){ window.switchAccount("ownerA"); }
export async function createUserWithEmailAndPassword(){ window.switchAccount("newShop"); }
export class GoogleAuthProvider {}
export class RecaptchaVerifier { clear(){} }
export async function signInWithPopup(){window.switchAccount("ownerB");}
export async function signInWithPhoneNumber(_,phone){
  window.phone=phone;
  return {confirm:async()=>window.switchAccount("ownerB")};
}
"""
STORE = """
export function getFirestore(){return {}}
export async function enableIndexedDbPersistence(){window.persistence=true}
export const doc=(_, ...path)=>path.join('/');
export const collection=doc;
export const increment=n=>n;
export function deleteDoc(){}
export async function addDoc(path,value){window.added=[path,value];}
export async function updateDoc(path,value){window.updated=[path,value];}
export async function setDoc(path,value){window.profileWrite=[path,value];}
export function onSnapshot(path,cb){
  const send=()=>{
    if(path.endsWith('profile')) return cb({data:()=>path.includes('newShop')?undefined:{shopName:'Test Store',ownerName:'Test Owner'}});
    if(path.endsWith('/customers'))return cb({docs:[{id:'c1',data:()=>({name:'Rita',phone:'',due:22})}]});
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
    page.emulate_media(reduced_motion='reduce')
    page.goto(URL,wait_until='domcontentloaded')
    ui=page.locator
    expect(ui('#dashStats .skel').first).to_be_visible()
    page.evaluate("window.ready=true; pending.forEach(fn=>fn())")
    expect(ui('#productTable tbody tr')).to_have_count(2)
    assert page.evaluate("window.persistence")
    assert ui('#topList b').count()==0
    ui('[data-nav="products"]').click()
    ui('#globalSearch').fill('low stock')
    expect(ui('#productTable tbody tr:visible')).to_have_count(0)
    ui('#globalSearch').fill('milk')
    expect(ui('#productTable tbody tr:visible')).to_have_count(1)
    ui('#searchClearBtn').click()
    expect(ui('#productTable tbody tr:visible')).to_have_count(2)
    ui('#productTable [onclick^="recordSale"]').first.click()
    for qty in ('0','1.5','4'):
        ui('#saleQtyInput').fill(qty)
        expect(ui('#saleConfirmBtn')).to_be_disabled()
    ui('#saleQtyInput').fill('2')
    expect(ui('#saleTotalPreview')).to_have_text('₹50')
    ui('#saleConfirmBtn').click()
    expect(ui('#saleModalBg')).to_be_hidden()
    writes=page.evaluate("writes")
    assert writes[0]==['users/ownerA/products/p0',{'stock':1,'unitsSold':6}]
    assert writes[1][0].startswith('users/ownerA/salesDays/') and writes[1][1]['amount']==50
    ui('#productTable [onclick^="openRestockModal"]').first.click()
    ui('#restockQtyInput').fill('9')
    ui('#restockConfirmBtn').click()
    assert page.evaluate('window.updated')==['users/ownerA/products/p0',{'stock':9}]
    ui('[data-nav="customers"]').click()
    expect(ui('#cTotal')).to_have_text('₹22')
    ui('#cName').fill('Vijay')
    ui('#cDue').fill('60')
    ui('#custForm button').click()
    assert page.evaluate('window.added')==['users/ownerA/customers',{'name':'Vijay','phone':'','due':60}]
    page.once("dialog",lambda d:d.accept())
    ui('[data-paid]').click()
    assert page.evaluate('window.updated')==['users/ownerA/customers/c1',{'due':0}]
    ui('[data-nav="assistant"]').click()
    expect(ui('#keyStatus')).to_have_text('Add your key to ask')
    ui('#keyButton').click()
    ui('#geminiKey').fill(api_key)
    ui('#saveKey').click()
    expect(ui('#keyModal')).to_be_hidden()
    expect(ui('#geminiKey')).to_have_value("")
    assert api_key not in page.evaluate("JSON.stringify([localStorage,sessionStorage])")
    ui('#chatInput').fill('What should I restock?')
    ui('#chatSendBtn').click()
    expect(ui('.msg-bubble').last).to_have_text("Check Milk. <b>restock</b>")
    assert ui('.msg-bubble b').count()==0
    page.set_viewport_size({"width":390,"height":825})
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    ui('#keyButton').click()
    ui('#removeKey').click()
    expect(ui('#keyModal')).to_be_hidden()
    assert not saved
    page.evaluate("switchAccount('ownerB')")
    expect(ui('#productTable tbody tr[data-product-name]')).to_have_count(0)
    expect(ui('#messages > div')).to_have_count(1)
    expect(ui('#cList')).not_to_contain_text('Rita')
    def logout():
        ui('[data-nav="settings"]').click()
        ui('#settings [onclick="logoutUser()"]').click()
        expect(ui('#authScreen')).to_be_visible()
    logout()
    ui('#gvGoogle').click()
    expect(ui('#appRoot')).to_be_visible()
    logout()
    ui('#gvNum').fill("9000000000")
    ui('#gvSend').click()
    assert page.evaluate('window.phone')=='+919000000000'
    ui('#gvOtp').fill('123456')
    ui('#gvOtpForm button').click()
    logout()
    ui('#signupTab').click()
    ui('#emailToggle').click()
    ui('#authEmail').fill('newShop@example.test')
    ui('#authPassword').fill(secrets.token_hex(12))
    ui('#authSubmit').click()
    expect(ui('#gvOnboard')).to_be_visible()
    ui('#obOwner').fill('Shreya')
    ui('#obMobile').fill('9000000000')
    ui('#obShop').fill('New shop')
    ui('#obAddress').fill('Test address')
    ui('#obForm button').first.click()
    assert page.evaluate('window.profileWrite[0]')=='users/newShop/meta/profile'
    expect(ui('#gvOnboard')).to_be_hidden()
    logout()
    ui('#emailToggle').click()
    ui('#authEmail').fill('ownerA@example.test')
    ui('#authPassword').fill(secrets.token_hex(12))
    ui('#authSubmit').click()
    expect(ui('#productTable tbody tr')).to_have_count(2)
    logout()
    ui('[onclick="enterDemoMode()"]').click()
    expect(ui('#productTable tbody tr')).to_have_count(6)
    ui('[data-mnav="products"]').click()
    assert page.evaluate("document.querySelector('#productTable').clientWidth < innerWidth")
    ui('#products [onclick="openModal()"]').click()
    ui('#newName').fill('Demo Rice')
    ui('#newPrice').fill('50')
    ui('#newStock').fill('20')
    ui('#addProdSubmitBtn').click()
    row=ui('#productTable tr[data-product-name="demo rice"]')
    row.locator('[onclick^="recordSale"]').click()
    ui('#saleQtyInput').fill('3')
    ui('#saleConfirmBtn').click()
    expect(row.locator('td').nth(3)).to_have_text('17')
    row.locator('[onclick^="openRestockModal"]').click()
    ui('#restockConfirmBtn').click()
    expect(row.locator('td').nth(3)).to_have_text('27')
    row.locator('[onclick^="openDeleteModal"]').click()
    ui('#deleteConfirmBtn').click()
    expect(row).to_have_count(0)
    ui('[data-mnav="customers"]').click()
    ui('#cName').fill('Demo entry')
    ui('#cDue').fill('200')
    ui('#custForm button').click()
    expect(ui('#cTotal')).to_have_text('₹200')
    ui('[data-nav="settings"]').click()
    ui('#sLimit').fill('3')
    ui('#setForm button').click()
    expect(ui('#pLow')).to_have_text('0')
    ui('[data-mnav="reports"]').click()
    expect(ui('#rStats')).to_contain_text('64,870')  # ₹64,720 starting balance plus 3 units at ₹50
    ui('#reports button').click()
    expect(ui('#keyButton')).to_be_hidden()
    ui('#chatInput').fill("What should I restock?")
    ui('#chatSendBtn').click()
    expect(ui('.msg-bubble').last).to_contain_text('No SKUs')
    ui('#chatInput').fill("Tell me a joke")
    ui('#chatSendBtn').click()
    expect(ui('.msg-bubble').last).to_contain_text('Ask about your dukan')
    logout()
    expect(ui('#cList')).not_to_contain_text('Demo entry')
    assert not errors, errors
    print("PASS: account switching, authentication flows, onboarding, search, sales, restocking, customer credit, personal keys, safe chat, mobile demo and reports")
    browser.close()
