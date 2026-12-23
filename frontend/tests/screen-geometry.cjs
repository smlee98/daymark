const assert = require("node:assert/strict");

// Measure what the page can use, not the outer box including its gutters.
async function assertContentBounds(page) {
  const width = page.viewportSize().width;
  const gutter = width >= 1024 ? 32 : width >= 640 ? 24 : 16;
  const actual = await page.getByRole("main").evaluate(el => {
    const rect = el.getBoundingClientRect();
    const css = getComputedStyle(el);
    return [rect.left + parseFloat(css.paddingLeft), rect.right - parseFloat(css.paddingRight)];
  });
  assert.deepEqual(actual, [(width >= 768 ? 240 : 0) + gutter, width - gutter],
    "shared content bounds at " + width);
}

module.exports = { assertContentBounds };
