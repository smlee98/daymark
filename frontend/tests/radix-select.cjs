// Select options render in a Radix portal, outside the section owning the trigger.
function selectOption(trigger, value) {
  const key = JSON.stringify(value === "" ? "__none__" : String(value));
  const page = trigger.page();
  return page.getByRole("option").and(page.locator("[data-value=" + key + "]"));
}

async function chooseOption(trigger, value, { expectedLabel, keyboard = false } = {}) {
  if (keyboard) {
    await trigger.press("Space");
  } else {
    await trigger.click();
  }
  const option = selectOption(trigger, value);
  const choice = expectedLabel
    ? option.and(trigger.page().getByRole("option", { name: expectedLabel, exact: true }))
    : option;
  if (keyboard) {
    await choice.press("Enter");
  } else {
    await choice.click();
  }
}

function selectedValue(trigger) {
  return trigger.getAttribute("data-selected-value");
}

module.exports = { chooseOption, selectedValue, selectOption };
