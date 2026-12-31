import sys; sys.path.insert(0,'tests')
from mock import *
H='http://localhost:4173/#f=78.507007,15.467817;78.508096,15.467559;78.507919,15.467073;78.506718,15.467073&n=Shared%20field&sown='+str(today-dt.timedelta(60))
import mock; mock.ZONE='44'
with sync_playwright() as p:
    MODE['limit']=1; b,pg,log=open_page(p,1200,720,H); pg.wait_for_function("document.querySelector('#notice').textContent",timeout=60000); print('limit ->',pg.inner_text('#notice')); b.close()
    MODE['limit']=0; b,pg,log=open_page(p,1200,720,H); pg.wait_for_selector('body[data-state=result]',timeout=60000); pg.wait_for_timeout(1500); first=pg.inner_text('.big'); MODE['limit']=1
    pg.evaluate("(async()=>{const c=await caches.open('neeru-weather-1');for(const k of await c.keys()){const r=await c.match(k);await c.put(k,new Response(await r.text(),{headers:{'x-saved':String(Date.now()-5*36e5)}}))}})()"); pg.wait_for_timeout(400); pg.reload(); pg.wait_for_selector('body[data-state=result]',timeout=60000); pg.wait_for_timeout(2500); print('stored weather used ->',first,pg.inner_text('.big')); b.close()
