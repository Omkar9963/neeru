import sys; sys.path.insert(0,'tests')
from mock import *
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--disable-gpu','--disable-3d-apis']); c=b.new_context(viewport=dict(width=1200,height=720),service_workers='block'); c.route('**/*',route); pg=c.new_page(); log=[]; pg.on('pageerror',lambda e:log.append(str(e))); pg.goto('http://localhost:4173/'); pg.wait_for_timeout(2500)
    print(pg.inner_text('#notice')); pg.click('#bySurvey'); pg.wait_for_timeout(1500); pg.click('#cSurveynumber'); pg.keyboard.type('300'); pg.keyboard.press('Enter'); pg.click('#useParcel'); pg.fill('[name=sown]',str(today-dt.timedelta(60))); pg.click('#setup .primary'); pg.wait_for_selector('body[data-state=result]',timeout=60000); pg.wait_for_timeout(2000); print(pg.inner_text('.name h2'),pg.inner_text('.big'),log); pg.screenshot(path='shots/nogl.png'); b.close()
