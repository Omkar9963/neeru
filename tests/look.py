import sys; sys.path.insert(0,'tests')
from mock import *
with sync_playwright() as p:
    b,pg,log=open_page(p,1440,810); pg.wait_for_timeout(3500); pg.screenshot(path='shots/1-start.png')
    pg.click('#example'); pg.wait_for_timeout(700); pg.screenshot(path='shots/2-reading.png')
    pg.wait_for_selector('body[data-state=result]',timeout=60000); pg.wait_for_timeout(5000); pg.screenshot(path='shots/3-result.png')
    print(pg.evaluate('JSON.stringify(neeru.block&&neeru.block.stats())'), pg.inner_text('#panel')[:1500])
    print('LOG',[l for l in log if 'GPU stall' not in l][:12]); b.close()
