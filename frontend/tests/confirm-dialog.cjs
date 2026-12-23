const assert = require("node:assert/strict");

async function respondToConfirmation(page, message, { cancel = false } = {}) {
  const dialog = page.getByRole("alertdialog");
  await dialog.waitFor();
  assert.match(await dialog.innerText(), message);
  if (cancel) {
    await dialog.getByRole("button", { name: "취소", exact: true }).and(page.locator(":focus")).waitFor();
    // Focus can arrive before Radix has finished mounting the nested alert layer.
    await dialog.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
    await page.keyboard.press("Escape");
  } else {
    await dialog.getByRole("button", { name: "확인", exact: true }).click();
  }
  await dialog.waitFor({ state: "hidden" });
}

module.exports = { respondToConfirmation };
