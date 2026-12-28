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
const auth = {};
export function getAuth(){return auth}
export function onAuthStateChanged(_,cb) {
  window.switchAccount = uid => cb(auth.currentUser = uid ? {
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
export function getDatabase(){return {}}
export const ref=(_,path)=>path;
export const increment=n=>({".sv":{increment:n}});
export const serverTimestamp=()=>({".sv":"timestamp"});
export function remove(){}
export async function push(path,value){window.added=[path,value];}
export async function update(path,value){window.updated=[path,value];}
function snap(value,key) {
  return {
    key, val:()=>value??null,
    child:path=>snap(path.split('/').reduce((v,k)=>v?.[k],value)),
    forEach:fn=>Object.entries(value??{}).forEach(([k,v])=>fn(snap(v,k))),
  };
}
const ledger={
  products:{
    p0:{name:'Milk',stock:3,price:25,unitsSold:4,category:'Dairy',emoji:'<b>test</b>'},
    p1:{name:'Bread',stock:12,price:20,unitsSold:20,category:'Food'},
  },
  customers:{c1:{name:'Rita',phone:'',due:22}},
};
export function onValue(path,cb) {
  window.activePath=path;
  const send=()=>{
    if(path==='users/newShop') return cb(snap(null));
    if(path==='users/prepaid') return cb(snap({plan:'paid'}));
    const isA=path==='users/ownerA';
    cb(snap({
      info:{shop:'Test Store',name:'Test Owner',ownerPhone:'9876543210'},
      plan:isA?'paid':'free',
      data:isA?ledger:{}
    }));
  };
  if(window.ready) send();
  else (window.pending ??= []).push(send);
  return ()=>{(window.stopped ??= []).push(path)};
}
export async function runTransaction(path,cb,options) {
  const data=structuredClone(ledger);
  if(window.soldOut) data.products.p0.stock=0;
  const result=cb(data);
  window.sale=[path,result,options];
  return {committed: result !== undefined};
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
                "firebase-auth.js":AUTH,"firebase-database.js":STORE}[route.request.url.split("/")[-1]]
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
    assert page.evaluate("window.activePath")=="users/ownerA"
    expect(ui('#pPlan')).to_have_text('Paid')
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
    path,ledger,options=page.evaluate("window.sale")
    assert path=='users/ownerA/data' and options=={'applyLocally': False}
    assert ledger['products']['p0']['stock']==1 and ledger['products']['p0']['unitsSold']==6
    assert ledger['customers']['c1']['due']==22
    day,=ledger['salesDays'].values()
    assert day['amount']==50 and day['units']==2
    assert page.evaluate("""async () => {
       window.soldOut=true;
       try {await window.__shopRecordSale(window.__getProducts()[0],1);return false;}
       catch {return window.sale[1] === undefined;}
       finally {window.soldOut=false;}
    }""")
    ui('#productTable [onclick^="openRestockModal"]').first.click()
    ui('#restockQtyInput').fill('9')
    ui('#restockConfirmBtn').click()
    assert page.evaluate('window.updated')==['users/ownerA/data/products/p0',{'stock':{'.sv':{'increment':9}}}]
    ui('[data-nav="customers"]').click()
    expect(ui('#cTotal')).to_have_text('₹22')
    ui('#cName').fill('Vijay')
    ui('#cDue').fill('60')
    ui('#custForm button').click()
    assert page.evaluate('window.added')==['users/ownerA/data/customers',{'name':'Vijay','phone':'','due':60}]
    page.once("dialog",lambda d:d.accept())
    ui('[data-paid]').click()
    assert page.evaluate('window.updated')==['users/ownerA/data/customers/c1',{'due':0}]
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
    ui('[data-nav="settings"]').click()
    ui('#sShop').fill('Renamed shop')
    ui('#setForm button').click()
    path,changes=page.evaluate('window.updated')
    assert path=='users/ownerA/info' and changes['shop']=='Renamed shop'
    assert not {'plan','createdAt','mail','ownerPhone'} & changes.keys()
    page.evaluate("switchAccount('ownerB')")
    assert page.evaluate("window.stopped")==['users/ownerA']
    assert page.evaluate("window.activePath")=='users/ownerB'
    expect(ui('#pPlan')).to_have_text('Free')
    expect(ui('#sEmail')).to_have_value('ownerB@example.test')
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
    path,account=page.evaluate('window.updated')
    assert path=='users/newShop' and account['plan']=='free'
    info=account['info']
    assert info['mail']=='newShop@example.test' and info['name']=='Shreya' and info['shop']=='New shop'
    assert info['createdAt']=={'.sv':'timestamp'} and info['ownerPhone']=='9000000000'
    expect(ui('#gvOnboard')).to_be_hidden()
    page.evaluate("switchAccount('prepaid')")
    expect(ui('#gvOnboard')).to_be_visible()
    ui('#obOwner').fill('Prepaid owner')
    ui('#obMobile').fill('9876501234')
    ui('#obShop').fill('Paid shop')
    ui('#obAddress').fill('Test address')
    ui('#obForm button').first.click()
    path,info=page.evaluate('window.updated')
    assert path=='users/prepaid/info' and 'plan' not in info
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
