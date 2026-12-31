# Runs the built app in Chrome with made-up weather and satellite answers, and takes pictures.
import json, math, struct, sys, time, datetime as dt, re, io
from playwright.sync_api import sync_playwright
from PIL import Image, ImageFilter
import numpy as np
rng=np.random.default_rng(3)
def tile():
    a=rng.normal(0,1,(32,32)); im=Image.fromarray(((a-a.min())/(a.max()-a.min())*255).astype('uint8')).resize((256,256),Image.BICUBIC); g=np.asarray(im)/255.
    c=np.stack([70+50*g,88+42*g,52+34*g],-1).astype('uint8'); b=io.BytesIO(); Image.fromarray(c).save(b,'PNG'); return b.getvalue()
TILES=[tile() for _ in range(6)]
b=io.BytesIO(); Image.new('RGBA',(256,256),(0,0,0,0)).save(b,'PNG'); BLANK=b.getvalue()
b=io.BytesIO(); Image.new('RGB',(256,256),(129,150,0)).save(b,'PNG'); FLAT=b.getvalue()
today=dt.date.today()
def hours(d0,d1):
    h=dict(time=[],temperature_2m=[],dew_point_2m=[],wind_speed_10m=[],shortwave_radiation=[],precipitation=[]); d=d0
    while d<=d1:
        n=d.toordinal(); wet=(n%17 in(3,4)) or n%23==0
        for k in range(24):
            h['time'].append(f'{d}T{k:02d}:00'); h['temperature_2m'].append(25+5.5*math.cos((k-14)/24*2*math.pi)+math.sin(n/9)); h['dew_point_2m'].append(18+2*math.sin(n/13)); h['wind_speed_10m'].append(2.2+math.sin(n/5+k/6)); h['shortwave_radiation'].append(max(0,(560 if wet else 870)*math.sin((k-6)/12*math.pi)) if 6<k<18 else 0); h['precipitation'].append((1.1 if n%17==3 else .5) if wet and 14<k<22 else 0)
        d+=dt.timedelta(1)
    return h
def scenes(a,b):
    out=[]; d=b
    while d>=a:
        if d.toordinal()%5==0: out.append(dict(id=f'S2B_{d:%Y%m%d}T051229_R019_T{ZONE}PGN_x',type='Feature',properties={'datetime':f'{d}T05:12:29Z','eo:cloud_cover':(d.toordinal()*7)%80,'s2:processing_baseline':'05.11'}))
        d-=dt.timedelta(1)
    return out
def npy(date,w,h,mode):
    n=date.toordinal(); age=(today-date).days; cloudy=(n//5)%3==0
    yy,xx=np.mgrid[0:h,0:w]; patch=.09*np.sin(xx/2.6+1)*np.cos(yy/3.1)-.10*np.exp(-((xx-w*.25)**2+(yy-h*.7)**2)/(w*h*.03))
    base=.17+.6/(1+math.exp((age-52)/8.5)) if mode=='green' else .2
    nd=np.clip(base+patch*(base/.6),.08,.9); red=np.full((h,w),.1); nir=red*(1+nd)/(1-nd); blue=np.full((h,w),.055)
    if cloudy: blue+=.2
    a=np.stack([(blue*1e4+1000),(red*1e4+1000),(nir*1e4+1000),np.where(cloudy,9,4)*np.ones((h,w)),np.full((h,w),65535)]).astype('<u2')
    f=io.BytesIO(); np.lib.format.write_array(f,a,version=(1,0)); return f.getvalue()
ZONE='43'
MODE={'m':'green','fail':None}
def route(r):
    u=r.request.url; cors={'access-control-allow-origin':'*'}
    if u.startswith('http://localhost'): return r.continue_()
    if 'World_Imagery' in u: return r.fulfill(body=TILES[hash(u)%6],content_type='image/png',headers=cors)
    if 'Boundaries' in u: return r.fulfill(body=BLANK,content_type='image/png',headers=cors)
    if 'elevation-tiles' in u: return r.fulfill(body=FLAT,content_type='image/png',headers=cors)
    if MODE['fail'] and MODE['fail'] in u: return r.fulfill(status=503,body='no',headers=cors)
    if MODE.get('limit') and 'open-meteo' in u: return r.fulfill(status=429,body='{"error":true,"reason":"Daily API request limit exceeded. Please try again tomorrow."}',headers=cors)
    J=lambda o:r.fulfill(body=json.dumps(o),content_type='application/json',headers=cors)
    if 'api.open-meteo.com/v1/forecast' in u: return J(dict(utc_offset_seconds=19800,elevation=427,hourly=hours(today-dt.timedelta(14),today+dt.timedelta(7))))
    if 'archive-api' in u:
        q=dict(re.findall(r'(start_date|end_date)=([\d-]+)',u)); return J(dict(utc_offset_seconds=19800,elevation=427,hourly=hours(dt.date.fromisoformat(q['start_date']),dt.date.fromisoformat(q['end_date']))))
    if r.request.method=='OPTIONS': return r.fulfill(status=204,headers={**cors,'access-control-allow-headers':'*'})
    if 'stac/v1/search' in u:
        a,b=json.loads(r.request.post_data)['datetime'].split('/'); return J(dict(features=scenes(dt.date.fromisoformat(a[:10]),min(today,dt.date.fromisoformat(b[:10])))))
    if '/item/bbox/' in u:
        w,h=map(int,re.search(r'/(\d+)x(\d+)\.npy',u).groups()); d=dt.datetime.strptime(re.search(r'S2B_(\d{8})',u).group(1),'%Y%m%d').date(); return r.fulfill(body=npy(d,w,h,MODE['m']),content_type='application/x-npy',headers=cors)
    if 'photon' in u: return J(dict(features=[dict(geometry=dict(coordinates=[78.48,15.48]),properties=dict(name='Nandyal',state='Andhra Pradesh',country='India'))]))
    r.abort()
def open_page(p,w,h,url='http://localhost:4173/',touch=False,**k):
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader'])
    c=b.new_context(viewport=dict(width=w,height=h),device_scale_factor=1,has_touch=touch,is_mobile=touch,service_workers='block',**k); c.route('**/*',route); pg=c.new_page(); log=[]
    pg.on('console',lambda m:log.append(m.type+': '+m.text) if m.type in('error','warning') else None); pg.on('pageerror',lambda e:log.append('PAGEERROR '+str(e))); pg.goto(url); return b,pg,log
