async function chooseDate(trigger, value) {
  await trigger.click();
  const picker = trigger.page().locator('[data-slot="popover-content"]');
  if (value) {
    const input = picker.getByRole("textbox");
    await input.fill(value);
    await input.press("Enter");
  } else {
    await picker.getByRole("button", { name: "지우기" }).click();
  }
  await picker.waitFor({ state: "hidden" });
}

module.exports = { chooseDate };
