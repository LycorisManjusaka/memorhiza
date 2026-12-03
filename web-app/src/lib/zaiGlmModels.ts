// The Z.AI-direct GLM model ids, in one place (2026-12-04).
//
// This list was written twice a few lines apart inside FamilyModelPicker.tsx —
// once to decide whether a saved model still exists on this provider, once to
// decide whether to render the "not on Z.AI" placeholder. Adding glm-5.4 to
// one and not the other would make a freshly-picked model render as the
// disabled placeholder: the <select> lying about what it just accepted. That
// component's own header describes the same failure for the price strings
// ("A copy of these lists is how the price strings came to live in five
// places once").
//
// It lives in lib/ and not in the component because the test loader cannot
// read .tsx (measured 2026-11-12: importing a .tsx from a server module type
// checks and runs under Next, then takes eleven test files down with it). Same
// shape as lib/runnerNotices.ts — the plain .ts holds the data, the component
// reads it.
//
// It must stay in step with the <option> rows in FamilyModelPicker: an id in
// the options but not here renders as the placeholder the instant it is
// chosen; an id here with no option can never be picked at all. Both
// directions are held by tests/glm54Wiring.test.ts.
export const ZAI_GLM_MODEL_IDS: readonly string[] = [
  'glm-5.4', 'glm-5.3', 'glm-5.3-flash', 'glm-5.2', 'glm-5.1', 'glm-5',
  'glm-5-turbo', 'glm-5v-turbo', 'glm-4.7', 'glm-4.6', 'glm-4.6v',
  'glm-4.6v-flash', 'glm-4.5-air',
];
