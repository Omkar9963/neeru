import sys; sys.path.insert(0,'tests')
import mock; from mock import *
H='http://localhost:4173/#f=78.507007,15.467817;78.508096,15.467559;78.507919,15.467073;78.506718,15.467073&n=Shared%20field&sown='+str(today-dt.timedelta(60))
import mock; mock.ZONE='44'
with sync_playwright() as p:
    for name,key in(('satellite down','stac/v1/search'),('images down','/item/bbox/'),('weather down','open-meteo')):
        MODE['fail']=key; b,pg,log=open_page(p,1200,720,H); pg.wait_for_function("document.querySelector('#notice').textContent",timeout=60000); print(name,'->',pg.inner_text('#notice'),'| state',pg.evaluate('document.body.dataset.state')); b.close()
    MODE['fail']=None; real=mock.npy; mock.npy=lambda d,w,h,m: real(dt.date(2026,1,1)+dt.timedelta(0),w,h,m) if False else cloudy(w,h)
    def cloudy(w,h):
        a=np.stack([np.full((h,w),4000)]*3+[np.full((h,w),9),np.full((h,w),65535)]).astype('<u2'); f=io.BytesIO(); np.lib.format.write_array(f,a,version=(1,0)); return f.getvalue()
    b,pg,log=open_page(p,1200,720,H); pg.wait_for_selector('body[data-state=result]',timeout=60000); pg.wait_for_timeout(1500); print('all cloud, sowing date ->',pg.inner_text('.warn'),'|',pg.inner_text('.big').replace('\n',''),'|',pg.inner_text('#layernote')); b.close()
    b,pg,log=open_page(p,1200,720,H.replace('&sown=','&from=2026-09-01&to=2026-11-30&x=')); pg.wait_for_function("document.querySelector('#notice').textContent",timeout=60000); print('all cloud, dates ->',pg.inner_text('#notice'),'| state',pg.evaluate('document.body.dataset.state')); b.close(); mock.npy=real
    b,pg,log=open_page(p,1200,720,H.replace('&sown=','&from=2025-11-01&to=2026-03-31&x=')); pg.wait_for_selector('body[data-state=result]',timeout=60000); pg.wait_for_timeout(1500); print('finished season ->',pg.inner_text('.top .note').replace('\n',' '),pg.inner_text('.big').replace('\n',''),'forecast days',pg.evaluate('dss.app.result.days.filter(d=>d.forecast).length'),'Now' in pg.inner_text('#panel')); b.close()
    b,pg,log=open_page(p,1200,720,H.split('&sown=')[0]); pg.wait_for_timeout(3500); print('link without dates -> state',pg.evaluate('document.body.dataset.state')); b.close()
    MODE['m']='bare'; b,pg,log=open_page(p,1200,720,H); pg.wait_for_selector('body[data-state=result]',timeout=60000); pg.wait_for_timeout(1500); print('shared link ->',pg.inner_text('.name h2'),pg.inner_text('.big'),'|',[l for l in log if 'KHR' not in l and 'Service' not in l and 'GPU' not in l]); b.close()
    b,pg,log=open_page(p,1200,720,'http://localhost:4173/#f=1,2;x'); pg.wait_for_timeout(3000); print('broken link -> state',pg.evaluate('document.body.dataset.state'),[l for l in log if 'KHR' not in l and 'Service' not in l and 'GPU' not in l]); b.close()
    b,pg,log=open_page(p,1200,720,H,reduced_motion='reduce'); pg.wait_for_selector('body[data-state=result]',timeout=60000); pg.wait_for_timeout(1200); pg.screenshot(path='shots/still.png'); print('reduced motion ok',[l for l in log if 'PAGEERROR' in l]); b.close()
