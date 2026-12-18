import asyncio, json
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--allow-file-access-from-files"])
        pg = await b.new_page(viewport={"width":460,"height":900}, device_scale_factor=2)
        errs=[]; pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("console", lambda m: m.type=="error" and errs.append(m.text))
        await pg.goto("http://127.0.0.1:8765/tests/index.html"); await pg.wait_for_timeout(500)
        await pg.screenshot(path="shot1.png", full_page=True)
        r = pg.locator("robo-vacuum-buddy-card")
        await r.locator("button.room[data-room='2']").click()
        await r.locator("button.room[data-room='3']").click()
        await r.locator(".chips[data-group='passes'] .chip[data-value='2']").click()
        await r.locator(".chips[data-group='mode'] .chip[data-value='vacuum']").click()
        await pg.screenshot(path="shot2.png", full_page=True)
        await r.locator("button.go").click(); await pg.wait_for_timeout(200)
        # simulate mode=vacuum state update
        await pg.evaluate("""()=>{const h={...hass,states:{...hass.states}};h.states['select.roborock_qv_35a_cleaning_mode']={...h.states['select.roborock_qv_35a_cleaning_mode'],state:'vacuum'};card.hass=h;}""")
        await pg.screenshot(path="shot3.png", full_page=True)
        print("calls:", json.dumps(await pg.evaluate("calls"), indent=0))
        print("errors:", errs)
        await b.close()
asyncio.run(main())
