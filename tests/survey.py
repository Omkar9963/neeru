import sys; sys.path.insert(0,'tests')
from mock import *
bad=lambda log:[l for l in log if not any(k in l for k in('GPU stall','Service Worker','KHR'))]
with sync_playwright() as p:
    b,pg,log=open_page(p,1440,810); pg.wait_for_timeout(2500); pg.screenshot(path='shots/s0.png')
    pg.click('#bySurvey'); pg.wait_for_timeout(7000); pg.screenshot(path='shots/s1.png'); print([i.input_value() for i in pg.locator('.combos input').all()], pg.inner_text('#parcel'))
    pg.click('#cSurveynumber'); pg.keyboard.type('27'); pg.wait_for_timeout(300); pg.screenshot(path='shots/s2.png'); print('list',pg.locator('#cSurveynumberl li').all_inner_texts()[:4])
    pg.keyboard.press('Backspace'); pg.keyboard.press('Backspace'); pg.keyboard.type('131'); pg.keyboard.press('Enter'); pg.wait_for_timeout(3500); pg.screenshot(path='shots/s3.png'); print(pg.inner_text('#parcel'))
    pg.click('#cSubdivision'); pg.wait_for_timeout(300); o=pg.locator('#cSubdivisionl li').all_inner_texts(); print(len(o),o[:5]); pg.locator('#cSubdivisionl li').nth(3).click(); pg.wait_for_timeout(3000); pg.screenshot(path='shots/s4.png'); print(pg.inner_text('#parcel'),pg.is_disabled('#useParcel'))
    pg.click('#cSurveynumber'); pg.keyboard.type('2'); pg.keyboard.press('Enter'); pg.wait_for_timeout(500); print('survey 2:',pg.inner_text('#parcel')); pg.click('#cSubdivision'); [print('   ',t) for t in pg.locator('#cSubdivisionl li').all_inner_texts()[:4]]; pg.keyboard.press('Escape')
    pg.mouse.click(900,300); pg.wait_for_timeout(2500); print('tap ->',[i.input_value() for i in pg.locator('.combos input').all()],pg.inner_text('#parcel'))
    pg.click('#cSurveynumber'); pg.keyboard.type('300'); pg.keyboard.press('Enter'); pg.wait_for_timeout(1500); pg.click('#useParcel'); pg.wait_for_timeout(1200); print('setup',pg.input_value('[name=name]')); pg.fill('[name=sown]',str(today-dt.timedelta(60))); pg.click('#setup .primary'); pg.wait_for_selector('body[data-state=result]',timeout=60000); pg.wait_for_timeout(3000); print(pg.inner_text('.name h2'),pg.inner_text('.big')); pg.screenshot(path='shots/s5.png'); print('LOG',bad(log)); b.close()
    b,pg,log=open_page(p,390,844,touch=True); pg.wait_for_timeout(2500); pg.screenshot(path='shots/sp0.png'); pg.tap('#bySurvey'); pg.wait_for_timeout(6000); pg.screenshot(path='shots/sp1.png'); pg.tap('#cSurveynumber'); pg.keyboard.type('300'); pg.wait_for_timeout(300); pg.keyboard.press('Enter'); pg.wait_for_timeout(3000); pg.screenshot(path='shots/sp2.png'); print('LOG',bad(log)); b.close()
