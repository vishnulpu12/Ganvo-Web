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
export class GoogleAuthProvider { static credential(token){return {token};} }
export async function signInWithCredential(_,credential) {
  if(credential.token!=='test-google-token')throw new Error("Wrong token");
  window.credentialUsed=true;
  window.switchAccount("ownerA");
}
export class RecaptchaVerifier { clear(){} }
export async function signInWithPopup(){window.switchAccount("ownerB");}
export async function signInWithPhoneNumber(_,phone){
  window.phone=phone;
  if(window.failPhone)throw {code:window.failPhone};
  return {confirm:async()=>window.switchAccount("ownerB")};
}
"""
STORE = """
export function getDatabase(){return {}}
export const ref=(_,path)=>path;
export const increment=n=>({".sv":{increment:n}});
export const serverTimestamp=()=>({".sv":"timestamp"});
export function remove(){}
export function push(path,value){if(value===undefined) return {key:path.endsWith("/bills")?"bill1":"newProduct"}; window.added=[path,value]; return Promise.resolve();}
export async function update(path,value){window.updated=[path,value];}
export async function set(path,value){window.savedPhoto=[path,value];}
function snap(value,key) {
  return {
    key, val:()=>value??null, exists:()=>value!=null,
    child:path=>snap(path.split('/').reduce((v,k)=>v?.[k],value)),
    forEach:fn=>Object.entries(value??{}).forEach(([k,v])=>fn(snap(v,k))),
  };
}
const ledger={
  products:{
    p0:{name:'Milk',stock:3,price:25,unitsSold:4,category:'Dairy',emoji:'<b>test</b>',barcode:'00001234'},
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
      data:isA?{...ledger,salesDays:{"2021-02-01":{date:"2021-02-01",units:3,amount:222},"2026-02-01":{date:"2026-02-01",units:1,amount:77}}}:{}
    }));
  };
  if(window.ready) send();
  else (window.pending ??= []).push(send);
  return ()=>{(window.stopped ??= []).push(path)};
}
export async function runTransaction(path,cb,options) {
  const data=structuredClone(ledger);
  if(path.endsWith('/products')){
    const result=cb(data.products);
    window.productWrite=result;
    return {committed:result!==undefined,snapshot:snap(result)};
  }
  if(window.soldOut) data.products.p0.stock=0;
  const result=cb(data);
  window.sale=[path,result,options];
  return {committed: result !== undefined, snapshot:snap(result)};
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
    paid={'ownerA':5}
    asks=[]
    packs=[{"id":"trial","label":"1-day trial","amount":100,"credits":1},{"id":"month","label":"1 month","amount":9900,"credits":100},{"id":"year","label":"1 year","amount":100000,"credits":1200}]
    def function(route):
        req=route.request
        uid=req.headers["authorization"].split()[1]
        data=req.post_data_json
        if data.get("action")=="createOrder":
            assert data=={"action":"createOrder","pack":"trial"}
            return route.fulfill(json={"orderId":"order_test","amount":100,"currency":"INR","keyId":"rzp_test"})
        if data.get("action")=="confirmOrder":
            assert data["orderId"]=="order_test" and data["paymentId"]=="pay_test"
            paid[uid]=1
        if "question" in data:
            assert data=={"question":"What should I restock?"} and paid.get(uid)
            asks.append(uid)
            paid[uid]-=1
        balance=paid.get(uid,0)
        route.fulfill(json={"paid":uid in paid,"credits":balance,"current":[{"credits":balance,"expiresAt":2100000000000}] if balance else [],"plans":packs,"trialUsed":False,"ready":True,"checkout":True,"answer":"Check Milk. <b>restock</b>"})
    def checkout(route):
        route.fulfill(body="""window.Razorpay=class {constructor(options){this.o=options} open(){this.o.handler({razorpay_payment_id:'pay_test',razorpay_signature:'test'})}}""",content_type="application/javascript")
    page.route("https://checkout.razorpay.com/v1/checkout.js",checkout)
    page.route("**/.netlify/functions/ask-ai",function)
    page.emulate_media(reduced_motion='reduce')
    page.goto(URL,wait_until='domcontentloaded')
    ui=page.locator
    for nav, path in [
        ("products", "/billing"), ("sales", "/sales"), ("inventory", "/inventory"),
        ("assistant", "/assistant"), ("customers", "/customers"),
        ("reports", "/reports"), ("settings", "/settings"),
    ]:
        ui(f'[data-nav="{nav}"]').click()
        expect(page).to_have_url(URL.rstrip("/") + path)
        expect(ui(f"#{nav}")).to_be_visible()
    page.go_back()
    expect(ui("#reports")).to_be_visible()
    page.go_forward()
    expect(ui("#settings")).to_be_visible()
    page.reload(wait_until="domcontentloaded")
    expect(ui("#settings")).to_be_visible()
    ui('[data-nav="dashboard"]').click()
    expect(page).to_have_url(URL)
    expect(ui('#dashStats .skel').first).to_be_visible()
    page.evaluate("window.ready=true; pending.forEach(fn=>fn())")
    expect(ui('#productTable tbody tr')).to_have_count(2)
    assert page.evaluate("window.activePath")=="users/ownerA"
    expect(ui('#pPlan')).to_have_text('Paid')
    desktop = page.viewport_size
    for width, height in [(320, 640), (640, 360), (768, 1024), (1024, 768), (1920, 1080)]:
        page.set_viewport_size({"width": width, "height": height})
        assert ui("nav[data-mobile]").is_visible() == (width < 1024)
        for section in page.evaluate("pages"):
            page.evaluate("showPage", section)
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (section, width)
    page.set_viewport_size(desktop)
    page.evaluate("showPage", "dashboard")
    assert ui('#topList b').count()==0
    expect(ui('#productsSearch')).to_be_hidden()
    ui('[data-nav="sales"]').click()
    expect(ui('#historyCustomFields')).to_be_hidden()
    for preset in ['today','yesterday','month']:
        ui(f'[data-range="{preset}"]').click()
        expect(ui('#historyCustomFields')).to_be_hidden()
        expect(ui(f'[data-range="{preset}"]')).to_have_attribute('aria-pressed','true')
    ui('[data-range="custom"]').click()
    expect(ui('#historyCustomFields')).to_be_visible()
    expect(ui('#historyFrom')).to_be_focused()
    ui('#historyYear').select_option('2021')
    expect(ui('#historySummary')).to_contain_text("₹222")
    expect(ui('#historyRows tr')).to_have_count(1)
    ui('#historyFrom').fill('2022-01-01')
    expect(ui('#historySummary')).to_contain_text("end date")
    ui('#historyReset').click()
    expect(ui('#historySummary')).to_contain_text('₹299')
    expect(ui('#historyCustomFields')).to_be_hidden()
    ui('[data-nav="dashboard"]').click()
    expect(ui('#dashStats')).to_contain_text('₹22')
    ui('#recordSale').click()
    expect(ui('#scanBill')).to_be_hidden()
    expect(ui('#productsSearch')).to_be_focused()
    ui('#productsCategory').select_option('dairy')
    expect(ui('#productTable tbody tr:visible')).to_have_count(1)
    expect(ui('#productTable tbody tr:visible')).to_contain_text('Milk')
    ui('#productsSearch').fill('bread')
    expect(ui('#productTable tbody tr:visible')).to_have_count(0)
    expect(ui('#productsEmpty')).to_be_visible()
    ui('#productsCategory').select_option('')
    ui('#productsSearch').fill('low stock')
    expect(ui('#productTable tbody tr:visible')).to_have_count(0)
    ui('#productsSearch').fill('milk')
    expect(ui('#productTable tbody tr:visible')).to_have_count(1)
    ui('[data-nav="inventory"]').click()
    expect(ui('#productsSearch')).to_have_value('')
    ui('#inventoryCategory').select_option('food')
    expect(ui('#invBody tr:visible')).to_contain_text('Bread')
    ui('#inventorySearch').fill('bread')
    expect(ui('#invBody tr:visible')).to_have_count(1)
    expect(ui('#invBody tr:visible')).to_contain_text('Bread')
    ui('[data-nav="products"]').click()
    expect(ui('#inventorySearch')).to_have_value('')
    ui('#productsSearch').fill('milk')
    ui('#productsClear').click()
    expect(ui('#productTable tbody tr:visible')).to_have_count(2)
    ui('#productTable [onclick^="recordSale"]').first.click()
    ui('#productTable [onclick^="recordSale"]').last.click()
    ui('#productTable [onclick^="recordSale"]').first.click()
    expect(ui('#cartSummary')).to_have_text('3 units · ₹70')
    ui('#cartBar button').click()
    ui('#saleCustomer').select_option('c1')
    for qty in ('0','1.5','4'):
        ui('#saleLines [data-qty="p0"]').fill(qty)
        expect(ui('#saleConfirmBtn')).to_be_disabled()
    ui('#saleLines [data-qty="p0"]').fill('2')
    expect(ui('#saleTotalPreview')).to_have_text('₹70')
    expect(ui('#saleConfirmBtn')).to_have_text('Save sale · ₹70')
    page.evaluate("window.soldOut=true")
    ui('#saleConfirmBtn').click()
    expect(ui('#saleError')).to_contain_text('Stock or price changed')
    assert page.evaluate("window.sale[1] === undefined")
    page.evaluate("window.soldOut=false")
    ui('#saleConfirmBtn').click()
    expect(ui('#saleModalBg')).to_be_hidden()
    expect(ui('#cartBar')).to_be_hidden()
    path,ledger,options=page.evaluate("window.sale")
    assert path=='users/ownerA/data' and options=={'applyLocally': False}
    assert ledger['products']['p0']['stock']==1 and ledger['products']['p0']['unitsSold']==6
    assert ledger['products']['p1']['stock']==11 and ledger['products']['p1']['unitsSold']==21
    assert ledger['customers']['c1']['due']==22
    day,=ledger['salesDays'].values()
    assert day['amount']==70 and day['units']==3
    bill=ledger['bills']['bill1']
    assert bill['customerName']=='Rita' and bill['customerId']=='c1' and bill['amount']==70
    assert bill['lines']=={'p0':{'name':'Milk','qty':2,'price':25},'p1':{'name':'Bread','qty':1,'price':20}}
    page.evaluate("window.savedBill = window.sale[1].bills.bill1; window.__getBills = () => [window.savedBill]; selectRange('today')")
    ui('[data-nav="sales"]').click()
    ui('#customerBills summary').click()
    expect(ui('#customerBills li').first).to_have_text('Milk × 2 · ₹50')
    ui('[data-range="yesterday"]').click()
    expect(ui('#customerBills')).to_have_text('No itemized bills for these dates.')
    ui('[data-nav="products"]').click()
    expect(ui('#productTable tbody tr').first.locator('button')).to_have_count(1)
    expect(ui('#productsSearch')).to_have_attribute('type','text')
    stale=page.evaluate("""async () => window.__shopSaveProduct(
      {name:'  MILK  ', category:'Dairy', price:30, stock:3, unitsSold:0})""")
    assert 'already exists' in stale['error']
    assert page.evaluate('window.productWrite === undefined')
    ui('[data-nav="inventory"]').click()
    ui('#invBody [onclick^="openRestockModal"]').first.click()
    ui('#restockConfirmBtn').click()
    assert page.evaluate('window.updated[0]')=='users/ownerA/data/products/p0'
    ui('#invBody [aria-label="Edit product"]').first.click()
    expect(ui('#newName')).to_have_value('Milk')
    expect(ui('#openingStockField')).to_be_hidden()
    ui('#newName').fill('  bReAd  ')
    ui('#addProdSubmitBtn').click()
    expect(ui('#productError')).to_contain_text('already exists')
    ui('#newName').fill('Milk')
    ui('#newPrice').fill('29.50')
    ui('#addProdSubmitBtn').click()
    expect(ui('#modalBg')).to_be_hidden()
    assert page.evaluate('window.productWrite.p0.price')==29.50
    assert page.evaluate('window.productWrite.p0.barcode')=='00001234'
    assert page.evaluate('window.productWrite.p0.stock')==3
    assert page.evaluate('window.productWrite.p0.unitsSold')==4
    ui('#inventory button[onclick="openModal()"]').click()
    ui('#newName').fill(' mIlK ')
    ui('#addProdSubmitBtn').click()
    expect(ui('#productError')).to_contain_text('already exists')
    ui('#newName').fill('Local chutney')
    expect(ui('#newCat option').last).to_have_text('Create new category…')
    ui('#newCat').select_option(label='Create new category…')
    expect(ui('#categoryName')).to_be_focused()
    ui('#addProdSubmitBtn').click()
    expect(ui('#productError')).to_contain_text('Enter a category name')
    ui('#categoryName').fill('  Local   foods ')
    expect(ui('#photoChoices')).to_have_count(0)
    expect(ui('#photoNone')).to_have_attribute('aria-pressed','true')
    ui('#productPhotoUpload').set_input_files('web/product-photos/milk-1.webp')
    expect(ui('#photoMessage')).to_contain_text('Uploaded photo selected')
    ui('#addProdSubmitBtn').click()
    expect(ui('#modalBg')).to_be_hidden()
    assert page.evaluate('window.productWrite.newProduct.category')=='Local foods'
    page.evaluate("__getProducts().push({...productWrite.newProduct,id:'newProduct'}); renderAll()")
    ui('#inventoryCategory').select_option('local foods')
    expect(ui('#invBody tr:visible')).to_contain_text('Local chutney')
    ui('#inventory button[onclick="openModal()"]').click()
    expect(ui('#newCat option').filter(has_text='Local foods')).to_have_count(1)
    page.keyboard.press('Escape')
    assert page.evaluate('window.savedPhoto[0]')=='users/ownerA/productPhotos/newProduct'
    assert page.evaluate('window.savedPhoto[1].startsWith("data:image/jpeg;base64,")')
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
    expect(ui('#creditStatus')).to_have_text('5 credits left')
    ui('[onclick*="restock"]').last.click()
    expect(ui('.msg-bubble').last).to_contain_text('Milk')
    assert not asks
    ui('#chatInput').fill('What should I restock?')
    ui('#chatSendBtn').click()
    expect(ui('.msg-bubble').last).to_have_text("Check Milk. <b>restock</b>")
    assert ui('.msg-bubble b').count()==0
    page.set_viewport_size({"width":390,"height":825})
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    expect(ui('#creditStatus')).to_have_text('4 credits left')
    assert asks==['ownerA']
    ui('[data-nav="settings"]').click()
    ui('#sCity').fill('l')
    expect(ui('#districtList option')).to_have_count(0)
    ui('#sCity').fill('lu')
    expect(ui('#districtList option[value="Ludhiana, Punjab"]')).to_have_count(1)
    ui('#sCity').fill('Ludhiana, Punjab')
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
    expect(ui('[data-mobile] button')).to_have_count(5)
    ui('[data-mnav="more"]').click()
    ui('#moreMenu button').filter(has_text='Ganvo Sahayak').click()
    expect(ui('#chatInput')).to_be_hidden()
    ui('[onclick*="today"]').last.click()
    expect(ui('.msg-bubble').last).to_contain_text("No sales")
    assert asks==['ownerA']
    ui('#ganvoAI').click()
    expect(ui('#packList button')).to_have_count(3)
    expect(ui('[data-pack="trial"]')).to_contain_text('1 credit')
    expect(ui('[data-pack="month"]')).to_contain_text('100 credits')
    expect(ui('[data-pack="year"]')).to_contain_text('1,200 credits')
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    ui('[data-pack="trial"]').click()
    expect(ui('#planModal')).to_be_hidden()
    expect(ui('#toastBox')).to_contain_text('Payment confirmed')
    expect(ui('#chatInput')).to_be_visible()
    ui('#chatInput').fill('What should I restock?')
    ui('#chatSendBtn').click()
    expect(ui('#chatInput')).to_be_hidden()
    expect(ui('#unlockChat')).to_be_visible()
    def logout():
        ui('[data-nav="settings"]').click()
        ui('#settings [onclick="logoutUser()"]').click()
        expect(ui('#authScreen')).to_be_visible()
        if ui('#mobileLogin').is_visible():
            ui('#mobileLogin').click()
    logout()
    ui('#gvGoogle').click()
    expect(ui('#appRoot')).to_be_visible()
    logout()
    expect(ui('#signupTab')).to_have_text('Sign up')
    expect(ui('text=Try Demo Dukan')).to_have_count(0)
    assert page.evaluate('typeof window.enterDemoMode')=='undefined'
    ui('#gvNum').fill("123")
    ui('#gvSend').click()
    expect(ui('#gvAuthMsg')).to_contain_text('10-digit')
    page.evaluate('window.failPhone="auth/captcha-check-failed"')
    ui('#gvNum').fill("+91 90000-00000")
    ui('#gvSend').click()
    expect(ui('#gvAuthMsg')).to_contain_text("auth/captcha-check-failed")
    page.evaluate('window.failPhone="auth/operation-not-allowed"')
    ui('#gvSend').click()
    expect(ui('#gvAuthMsg')).to_contain_text('Firebase Phone provider')
    page.evaluate('window.failPhone=false')
    ui('#signupTab').click()
    ui('#gvSend').click()
    assert page.evaluate('window.phone')=='+919000000000'
    expect(ui('#gvPhoneForm')).to_be_hidden()
    expect(ui('#authTabs')).to_be_hidden()
    ui('#changeNumber').click()
    expect(ui('#gvNum')).to_be_focused()
    ui('#gvSend').click()
    ui('#gvOtp').fill('123456')
    expect(ui('#gvResend')).to_be_disabled()
    ui('#gvOtpForm button').first.click()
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
    page.set_viewport_size({"width":360,"height":780})
    page.add_init_script("""window.GanvoAndroid={
      postMessage(raw) {
        const {id,action}=JSON.parse(raw);
        const response=window.responses.shift();
        if(action!==response.action) throw new Error('Unexpected native action');
        this.onmessage({data:JSON.stringify({id, ...response})});
      }
    };
    window.responses=[
      {action:'google',error:'cancelled'}, {action:'google',value:'test-google-token'},
      {action:'scan',value:'00001234'}, {action:'scan',value:'00001234'},
      {action:'scan',value:'00001234'}, {action:'scan',value:'00009999'},
      {action:'camera',error:'permission'}, {action:'camera',value:'data:image/jpeg;base64,YQ=='}
    ]""")
    page.reload(wait_until='domcontentloaded')
    page.evaluate("window.ready=true; pending.forEach(fn=>fn()); switchAccount(null)")
    expect(ui('.auth-story h1')).to_be_visible()
    expect(ui('.sample-register')).to_be_visible()
    expect(ui('#gvNum')).to_be_hidden()
    ui('#mobileSignup').click()
    expect(ui('#authTitle')).to_have_text('Sign up')
    ui('#authBack').click()
    expect(ui('.sample-register')).to_be_visible()
    ui('#mobileLogin').click()
    expect(ui('#authTitle')).to_have_text('Log in to your dukan')
    assert ui('#authScreen').evaluate('el => el.scrollWidth <= el.clientWidth')
    expect(ui('#gvGoogle')).to_be_visible()
    ui('#gvNum').fill('9000000000')
    ui('#gvSend').click()
    expect(ui('#gvOtpForm')).to_be_visible()
    assert page.evaluate('ganvoBack()')
    expect(ui('#gvPhoneForm')).to_be_visible()
    ui('#gvGoogle').click()
    expect(ui('#gvGoogle')).to_be_enabled()
    ui('#gvGoogle').click()
    expect(ui('#appRoot')).to_be_visible()
    assert page.evaluate('window.credentialUsed')
    ui('[data-mnav="products"]').click()
    ui('#scanBill').click()
    ui('#scanBill').click()
    expect(ui('#cartSummary')).to_have_text('2 units · ₹50')
    ui('[data-mnav="inventory"]').click()
    ui('#inventory button[onclick="openModal()"]').click()
    ui('#newName').fill('Curd')
    ui('#newPrice').fill('45')
    ui('#newStock').fill('5')
    ui('#scanProduct').click()
    expect(ui('#newBarcode')).to_have_value('00001234')
    ui('#addProdSubmitBtn').click()
    expect(ui('#productError')).to_contain_text('linked to another product')
    ui('#scanProduct').click()
    ui('#cameraPhoto').click()
    expect(ui('#photoMessage')).to_contain_text('permission')
    ui('#cameraPhoto').click()
    expect(ui('#photoMessage')).to_contain_text('Camera photo selected')
    ui('#addProdSubmitBtn').click()
    expect(ui('#modalBg')).to_be_hidden()
    assert page.evaluate('productWrite.newProduct.barcode')=='00009999'
    assert page.evaluate('savedPhoto[1]')=='data:image/jpeg;base64,YQ=='
    assert not errors, errors
    print("PASS: account switching, phone errors and retry, signup, history, search, districts, sales, stock, credit, Quick Queries, prepaid chat and mobile checkout")
    browser.close()
