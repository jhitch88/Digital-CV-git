const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const projectDir = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(projectDir, "app.js"), "utf8");

function renderPage(ledger, { reducedMotion = false, today = "2026-11-15T12:00:00" } = {}) {
  const nodes = new Map();
  const timers = new Map();
  let nextTimer = 0;
  const RealDate = Date;
  class MockDate extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [today]));
    }
  }
  function makeNode() {
    return {
      innerHTML: "",
      textContent: "",
      children: [],
      attributes: {},
      listeners: {},
      style: { setProperty() {} },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(name, callback) { this.listeners[name] = callback; },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      querySelectorAll() { return []; }
    };
  }
  const document = {
    createElement() { return makeNode(); },
    querySelector(selector) {
      if (!nodes.has(selector)) {
        nodes.set(selector, makeNode());
      }
      return nodes.get(selector);
    }
  };
  const context = vm.createContext({
    document,
    Date: MockDate,
    window: { matchMedia: () => ({ matches: reducedMotion }) },
    Intl,
    setTimeout(callback, delay) {
      const id = ++nextTimer;
      timers.set(id, { callback: () => { timers.delete(id); callback(); }, delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); }
  });
  vm.runInContext(`${ledger}\n${app}`, context);
  return { nodes, context, timers };
}

test("weekly tide report is available only on Sundays", () => {
  const ledger = `const scores = ${JSON.stringify(weeklyLedger())};`;
  for (const today of ["2026-11-16T12:00:00", "2026-11-17T12:00:00", "2026-11-18T12:00:00", "2026-11-19T12:00:00", "2026-11-20T12:00:00", "2026-11-21T12:00:00"]) {
    const { nodes, timers } = renderPage(ledger, { today });
    assert.equal(nodes.get("#weekly").hidden, true);
    assert.equal(nodes.get("#weekly-detail").innerHTML, "");
    assert.equal(nodes.get("#weekly-celebration").hidden, true);
    assert.equal(timers.size, 0);
  }
  const sunday = renderPage(ledger, { today: "2026-11-22T12:00:00" });
  assert.equal(sunday.nodes.get("#weekly").hidden, false);
  assert.match(sunday.nodes.get("#weekly-detail").innerHTML, /Week wrapped/);
});

test("published November 22 scores complete the Sunday weekly report", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const sunday = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-11-22"));`, { today: "2026-11-22T12:00:00" });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-11-22"))', sunday.context));
  assert.deepEqual(entries.map(({ player, points }) => [player, points]), [
    ["Steven", 390], ["Brady", 285], ["Jimmy", 250], ["Kasra", 250], ["Chris", 210]
  ]);
  const detail = sunday.nodes.get("#weekly-detail").innerHTML;
  assert.equal(sunday.nodes.get("#weekly").hidden, false);
  assert.equal(sunday.nodes.get("#week-select").value, "2026-11-16");
  assert.match(detail, /Week wrapped/);
  assert.match(detail, /Place after each round/);
  assert.match(detail, /Mon 16/);
  assert.match(detail, /Sun 22/);
  assert.match(detail, /2,575 pts/);
  assert.match(detail, /7 of 7 rounds complete/);
  assert.match(detail, /Steven wins the week by 105 points/);
  assert.match(detail, /Steven<\/strong><span>2,575 pts/);
  assert.match(detail, /Jimmy<\/strong><span>2,470 pts/);
  assert.match(detail, /Brady<\/strong><span>2,290 pts/);
  const monday = renderPage(ledger, { today: "2026-11-23T12:00:00" });
  assert.equal(monday.nodes.get("#weekly").hidden, true);
});

function renderLedger(ledger) {
  return renderPage(ledger).nodes.get("#standings-body").innerHTML;
}

function playerRow(html, player) {
  const row = html.split("</tr>").find((entry) => entry.includes(`</span>${player}`));
  assert.ok(row, `Missing standings row for ${player}`);
  return row;
}

test("season displays averages while rankings and lead gaps remain based on total points", () => {
  const { nodes } = renderPage(`const scores = [
    { date: "2026-11-01", player: "Steven", points: 100 },
    { date: "2026-11-01", player: "Jimmy", points: 150 },
    { date: "2026-11-02", player: "Steven", points: 0 },
    { date: "2026-11-03", player: "Steven", points: 100 },
    { date: "2026-11-04", player: "Steven", points: 900 },
    { date: "2026-11-04", player: "Jimmy", points: 0, pending: true }
  ];`);
  const standings = nodes.get("#standings-body").innerHTML;
  assert.equal(nodes.get("#champion-name").textContent, "Steven");
  assert.equal(nodes.get("#champion-total").textContent, "65");
  assert.equal(nodes.get("#champion-season-total").textContent, "200 TOTAL POINTS");
  assert.equal(nodes.get("#champion-lead").textContent, "+50 TOTAL PTS AHEAD");
  assert.match(playerRow(standings, "Steven"), /class="points-cell">65<\/td>/);
  assert.match(playerRow(standings, "Jimmy"), /class="points-cell">150<\/td>/);
  assert.match(playerRow(standings, "Jimmy"), /class="lead-value">−50<\/span>/);
  assert.match(playerRow(standings, "Brady"), /class="points-cell">—<\/td>/);
  assert.ok(standings.indexOf("</span>Steven") < standings.indexOf("</span>Jimmy"));
});

test("averages round to the nearest five, including halfway and confirmed zero scores", () => {
  const { nodes } = renderPage(`const scores = [
    { date: "2026-11-01", player: "Jimmy", points: 10 },
    { date: "2026-11-02", player: "Jimmy", points: 15 },
    { date: "2026-11-01", player: "Chris", points: 10 },
    { date: "2026-11-02", player: "Chris", points: 10 },
    { date: "2026-11-03", player: "Chris", points: 15 },
    { date: "2026-11-01", player: "Brady", points: 0 }
  ];`);
  const standings = nodes.get("#standings-body").innerHTML;
  assert.match(playerRow(standings, "Jimmy"), /class="points-cell">15<\/td>/);
  assert.match(playerRow(standings, "Chris"), /class="points-cell">10<\/td>/);
  assert.match(playerRow(standings, "Brady"), /class="points-cell">0<\/td>/);
  assert.match(playerRow(standings, "Kasra"), /class="points-cell">—<\/td>/);
});

test("Krillion celebration showcases the golden shrimp and cleans up", () => {
  const { nodes, context, timers } = renderPage(`const scores = [
    { date: "2026-11-01", player: "Jimmy", points: 400, event: "krillion" }
  ];`);
  const particles = nodes.get("#celebration-particles");
  const announcements = nodes.get("#celebration-announcements");
  assert.equal(particles.children.length, 1);
  assert.equal(particles.children[0].className, "krillion-shrine");
  assert.match(particles.children[0].innerHTML, /src="images\/goldkrill\.png" alt=""/);
  assert.ok(fs.existsSync(path.join(projectDir, "images", "goldkrill.png")));
  assert.match(announcements.children[0].children[0].textContent, /ONE IN A KRILLION/);
  assert.match(announcements.children[0].children[1].textContent, /Jimmy · Nov 1/);
  const timer = [...timers.values()][0];
  assert.equal(timer.delay, 4500);
  timer.callback();
  assert.equal(particles.children.length, 0);
  assert.equal(announcements.children.length, 0);
  vm.runInContext('celebrateRound("2026-11-01"); celebrateRound("2026-11-02")', context);
  assert.equal(particles.children.length, 0);
  assert.equal(announcements.children.length, 0);
  assert.equal(timers.size, 0);
});

test("mixed celebrations retain squid particles and one shrine, with a still shrine for reduced motion", () => {
  const ledger = `const scores = [
    { date: "2026-11-01", player: "Jimmy", points: 400, event: "krillion" },
    { date: "2026-11-01", player: "Steven", points: 390, event: "krillion" },
    { date: "2026-11-01", player: "Chris", points: 300, event: "squid" }
  ];`;
  for (const reducedMotion of [false, true]) {
    const { nodes } = renderPage(ledger, { reducedMotion });
    const particles = nodes.get("#celebration-particles").children;
    assert.equal(particles.filter((node) => node.className === "krillion-shrine").length, 1);
    assert.equal(particles.filter((node) => node.className === "celebration-particle squid").length, reducedMotion ? 0 : 28);
    const cards = nodes.get("#celebration-announcements").children;
    assert.equal(cards.length, 1);
    assert.match(cards[0].children[0].textContent, /ROUND CELEBRATION/);
    assert.match(cards[0].children[1].textContent, /Squid party: Chris · Krillion: Jimmy and Steven · Nov 1/);
  }
});

test("exactly two squid parties add spotlights without replacing particles or announcements", () => {
  for (const [count, reducedMotion] of [[1, false], [2, false], [3, false], [2, true]]) {
    const entries = ["Brady", "Steven", "Chris"].slice(0, count).map((player) => ({
      date: "2026-11-17", player, points: 350, event: "squid"
    }));
    const { nodes, context, timers } = renderPage(`const scores = ${JSON.stringify(entries)};`, { reducedMotion });
    const particles = nodes.get("#celebration-particles");
    const announcements = nodes.get("#celebration-announcements");
    const spotlights = () => particles.children.filter(({ className }) => className === "squid-spotlights");
    const showSpotlights = count === 2 && !reducedMotion;
    assert.equal(spotlights().length, showSpotlights ? 1 : 0);
    assert.equal(particles.children.filter(({ className }) => className === "celebration-particle squid").length, reducedMotion ? 0 : 28);
    assert.equal(announcements.children.length, 1);
    if (count === 2) {
      assert.match(announcements.children[0].children[0].textContent, /SQUID PARTIES/);
      assert.match(announcements.children[0].children[1].textContent, /Steven and Brady · Nov 17/);
    }
    if (showSpotlights) {
      assert.equal(spotlights()[0].children.length, 4);
      [...timers.values()][0].callback();
      assert.equal(particles.children.length, 0);
      assert.equal(announcements.children.length, 0);
      vm.runInContext('celebrateRound("2026-11-17");', context);
      assert.equal(spotlights().length, 1);
      vm.runInContext('celebrateRound("2026-11-16");', context);
      assert.equal(spotlights().length, 0);
    }
  }
});

test("six squids add a modest deluge and a shout-out alongside the double party", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  for (const reducedMotion of [false, true]) {
    const { nodes, context, timers } = renderPage(ledger, { reducedMotion, today: "2026-11-23T12:00:00" });
    changeSelect(nodes, "#season-select", "2026-11");
    nodes.get("#round-selector").listeners.click({
      target: { closest: () => ({ dataset: { date: "2026-11-23" } }) }
    });
    const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-11-23"))', context));
    assert.deepEqual(entries.map(({ player, points, event, squidCount }) => [player, points, event || null, squidCount || null]), [
      ["Steven", 445, "squid", 6], ["Jimmy", 330, "squid", null], ["Kasra", 250, null, null],
      ["Brady", 200, null, null], ["Chris", 170, null, null]
    ]);
    const particles = nodes.get("#celebration-particles");
    const cards = nodes.get("#celebration-announcements").children;
    assert.equal(cards.length, 1);
    assert.match(cards[0].children[1].textContent, /Steven and Jimmy · Nov 23/);
    assert.match(cards[0].children[2].textContent, /Steven: 6 of 7 squids/);
    assert.match(nodes.get("#round-detail").innerHTML, /6\/7 SQUIDS/);
    assert.equal(particles.children.filter(({ className }) => className === "celebration-particle squid").length, reducedMotion ? 0 : 42);
    assert.equal(particles.children.filter(({ className }) => className === "squid-spotlights").length, reducedMotion ? 0 : 1);
    [...timers.values()][0].callback();
    assert.equal(particles.children.length, 0);
    vm.runInContext('celebrateRound("2026-11-23"); celebrateRound("2026-11-21")', context);
    assert.equal(particles.children.filter(({ className }) => className === "celebration-particle squid").length, reducedMotion ? 0 : 28);
  }
});

test("squid counts must describe a squid party and be between five and seven", () => {
  for (const [event, squidCount] of [["squid", 4], ["squid", 8], ["squid", 6.5], ["squid", "6"], ["krillion", 6], [undefined, 6]]) {
    const entry = { date: "2026-11-23", player: "Steven", points: 445, event, squidCount };
    assert.throws(() => renderPage(`const scores = ${JSON.stringify([entry])};`), /ledger could not be loaded/);
  }
  for (const squidCount of [5, 7]) {
    const entry = { date: "2026-11-23", player: "Steven", points: 445, event: "squid", squidCount };
    const { nodes } = renderPage(`const scores = ${JSON.stringify([entry])};`);
    assert.equal(nodes.get("#celebration-particles").children.filter(({ className }) => className === "celebration-particle squid").length, 28);
  }
});

test("seven squids summon one giant squid alongside other celebrations and clean up", () => {
  const entries = [
    { date: "2026-12-01", player: "Jimmy", points: 420, event: "squid", squidCount: 7 },
    { date: "2026-12-01", player: "Steven", points: 390, event: "squid", squidCount: 7 },
    { date: "2026-12-01", player: "Kasra", points: 380, event: "krillion" },
    { date: "2026-12-02", player: "Jimmy", points: 300, event: "squid" }
  ];
  for (const reducedMotion of [false, true]) {
    const { nodes, context, timers } = renderPage(`const scores = ${JSON.stringify(entries)};`, { reducedMotion });
    vm.runInContext('celebrateRound("2026-12-01")', context);
    const particles = nodes.get("#celebration-particles");
    const card = nodes.get("#celebration-announcements").children[0];
    assert.match(card.children[1].textContent, /Squid party: Jimmy and Steven · Krillion: Kasra/);
    assert.match(card.children[2].textContent, /Jimmy and Steven: 7 of 7 squids/);
    assert.equal(particles.children.filter(({ className }) => className === "giant-squid").length, 1);
    assert.equal(particles.children.filter(({ className }) => className === "krillion-shrine").length, 1);
    assert.equal(particles.children.filter(({ className }) => className === "squid-spotlights").length, reducedMotion ? 0 : 1);
    assert.equal(particles.children.filter(({ className }) => className === "celebration-particle squid").length, reducedMotion ? 0 : 28);
    assert.equal([...timers.values()][0].delay, 7000);
    [...timers.values()][0].callback();
    assert.equal(particles.children.length, 0);
    assert.equal(nodes.get("#celebration-announcements").children.length, 0);
    vm.runInContext('celebrateRound("2026-12-01"); celebrateRound("2026-12-02")', context);
    assert.equal(particles.children.filter(({ className }) => className === "giant-squid").length, 0);
    assert.equal([...timers.values()][0].delay, 4500);
  }
});

test("November 21 celebrates Briles alongside the two squid parties in one card and the round recap", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  for (const reducedMotion of [false, true]) {
    const { nodes, context } = renderPage(ledger, { reducedMotion, today: "2026-11-21T12:00:00" });
    changeSelect(nodes, "#season-select", "2026-11");
    nodes.get("#round-selector").listeners.click({
      target: { closest: () => ({ dataset: { date: "2026-11-21" } }) }
    });
    const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-11-21"))', context));
    assert.deepEqual(entries.map(({ player, points, event }) => [player, points, event || null]), [
      ["Jimmy", 415, "squid"], ["Steven", 340, "squid"], ["Kasra", 335, null],
      ["Brady", 305, null], ["Chris", 245, null]
    ]);
    const cards = nodes.get("#celebration-announcements").children;
    assert.equal(cards.length, 1);
    assert.match(cards[0].children[0].textContent, /SQUID PARTIES/);
    assert.match(cards[0].children[1].textContent, /Jimmy and Steven · Nov 21/);
    assert.match(cards[0].children[2].textContent, /Briles.*Brady and family/);
    assert.equal(nodes.get("#celebration-particles").children.filter(({ className }) => className === "squid-spotlights").length, reducedMotion ? 0 : 1);
    assert.match(nodes.get("#round-detail").innerHTML, /Briles.*Brady and family/);
    vm.runInContext('renderRoundDetail("2026-11-20"); celebrateRound("2026-11-20");', context);
    assert.doesNotMatch(nodes.get("#round-detail").innerHTML, /Briles/);
    assert.equal(nodes.get("#celebration-announcements").children[0].children.length, 2);
    vm.runInContext('renderRoundDetail("2026-11-21"); celebrateRound("2026-11-21");', context);
    assert.match(nodes.get("#round-detail").innerHTML, /Briles/);
    assert.equal(nodes.get("#celebration-announcements").children.length, 1);
  }
});

test("the November 21 milestone can celebrate without a game event", () => {
  const { nodes, context } = renderPage(`const scores = [
    { date: "2026-11-21", player: "Brady", points: 305 }
  ];`);
  const card = nodes.get("#celebration-announcements").children[0];
  assert.match(card.children[0].textContent, /SPECIAL CELEBRATION/);
  assert.match(card.children[2].textContent, /Briles/);
  vm.runInContext('celebrateRound("2026-11-22")', context);
  assert.equal(nodes.get("#celebration-announcements").children.length, 0);
});

test("latest round shows season rank movement from the prior round", () => {
  const html = renderLedger(`const scores = [
    { date: "2026-11-05", player: "Steven", points: 1820 },
    { date: "2026-11-05", player: "Jimmy", points: 1810 },
    { date: "2026-11-05", player: "Kasra", points: 1625 },
    { date: "2026-11-05", player: "Chris", points: 1515 },
    { date: "2026-11-05", player: "Brady", points: 1285 },
    { date: "2026-11-06", player: "Steven", points: 355 },
    { date: "2026-11-06", player: "Jimmy", points: 215 },
    { date: "2026-11-06", player: "Kasra", points: 410 },
    { date: "2026-11-06", player: "Chris", points: 325 },
    { date: "2026-11-06", player: "Brady", points: 385 }
  ];`);
  assert.match(playerRow(html, "Kasra"), /class="rank-movement up" aria-label="Up 1 place since the previous round"/);
  assert.match(playerRow(html, "Jimmy"), /class="rank-movement down" aria-label="Down 1 place since the previous round"/);
  assert.match(playerRow(html, "Steven"), /class="rank-movement steady" aria-label="No change since the previous round"/);
});

test("ties use shared ranks and a new player has no prior movement", () => {
  const html = renderLedger(`const scores = [
    { date: "2026-11-01", player: "Kasra", points: 100 },
    { date: "2026-11-01", player: "Jimmy", points: 90 },
    { date: "2026-11-01", player: "Steven", points: 50 },
    { date: "2026-11-02", player: "Jimmy", points: 10 },
    { date: "2026-11-02", player: "Chris", points: 200 }
  ];`);
  assert.match(playerRow(html, "Chris"), /class="rank-movement new"/);
  assert.match(playerRow(html, "Kasra"), /class="rank-movement down" aria-label="Down 1 place/);
  assert.match(playerRow(html, "Jimmy"), /class="rank-movement steady"/);
  assert.match(playerRow(html, "Steven"), /class="rank-movement down" aria-label="Down 1 place/);
  assert.doesNotMatch(playerRow(html, "Brady"), /rank-movement/);
});

test("first round marks players as new rather than inventing previous ranks", () => {
  const html = renderLedger('const scores = [{ date: "2026-11-01", player: "Jimmy", points: 10 }];');
  assert.match(playerRow(html, "Jimmy"), /class="rank-movement new" aria-label="No previous standing"/);
  assert.doesNotMatch(playerRow(html, "Kasra"), /rank-movement/);
});

test("a new sole leader gets a crown-change subtitle on the latest finalized round", () => {
  const { nodes } = renderPage(`const scores = [
    { date: "2026-11-01", player: "Steven", points: 100 },
    { date: "2026-11-02", player: "Kasra", points: 150 }
  ];`);
  assert.equal(nodes.get("#champion-name").textContent, "Kasra");
  assert.equal(nodes.get("#champion-subtitle").textContent, "Kasra takes the crown today. Who's coming for it?");
});

test("commanding lead commentary varies by day but stays stable on rerender and reload", () => {
  const ledger = `const scores = [
    { date: "2026-11-01", player: "Steven", points: 200 },
    { date: "2026-11-01", player: "Jimmy", points: 100 },
    { date: "2026-11-02", player: "Steven", points: 200 },
    { date: "2026-11-02", player: "Jimmy", points: 100 }
  ];`;
  const messages = new Set();
  for (let day = 15; day <= 22; day += 1) {
    const today = `2026-11-${day}T12:00:00`;
    const { nodes, context } = renderPage(ledger, { today });
    const message = nodes.get("#champion-subtitle").textContent;
    messages.add(message);
    vm.runInContext("render()", context);
    assert.equal(nodes.get("#champion-subtitle").textContent, message);
    assert.equal(renderPage(ledger, { today }).nodes.get("#champion-subtitle").textContent, message);
  }
  assert.ok(messages.size > 1);
  assert.ok(messages.has("A commanding lead. The rest of the crew is plotting a comeback."));
});

test("close leads and ties keep their specific champion commentary", () => {
  for (const [jimmyScore, expected] of [
    [95, "Just 5 total points ahead of Jimmy. Anything can happen."],
    [100, "Jimmy and Steven are neck and neck."]
  ]) {
    const { nodes } = renderPage(`const scores = [
      { date: "2026-11-01", player: "Steven", points: 100 },
      { date: "2026-11-01", player: "Jimmy", points: ${jimmyScore} },
      { date: "2026-11-02", player: "Steven", points: 0 },
      { date: "2026-11-02", player: "Jimmy", points: 0 }
    ];`);
    assert.equal(nodes.get("#champion-subtitle").textContent, expected);
  }
});

test("provisional rounds do not trigger a new-champion subtitle", () => {
  const { nodes } = renderPage(`const scores = [
    { date: "2026-11-01", player: "Steven", points: 100 },
    { date: "2026-11-02", player: "Kasra", points: 150 },
    { date: "2026-11-03", player: "Steven", points: 0, pending: true }
  ];`);
  assert.equal(nodes.get("#champion-name").textContent, "Kasra");
  assert.notEqual(nodes.get("#champion-subtitle").textContent, "Kasra takes the crown today. Who's coming for it?");
});

const partialLedger = `const scores = [
  { date: "2026-11-08", player: "Brady", points: 100 },
  { date: "2026-11-08", player: "Jimmy", points: 200 },
  { date: "2026-11-09", player: "Brady", points: 360 },
  { date: "2026-11-09", player: "Jimmy", points: 295 },
  { date: "2026-11-09", player: "Kasra", points: 390 },
  { date: "2026-11-09", player: "Chris", points: 0, pending: true },
  { date: "2026-11-09", player: "Steven", points: 0, pending: true }
];`;

test("pending zeros display provisionally without changing official results", () => {
  const baseline = renderPage(`const scores = [
    { date: "2026-11-08", player: "Brady", points: 100 },
    { date: "2026-11-08", player: "Jimmy", points: 200 }
  ];`);
  const { nodes, context } = renderPage(partialLedger);
  for (const selector of [
    "#standings-body", "#most-wins", "#biggest-score", "#squid-count", "#rank-chart"
  ]) {
    assert.equal(nodes.get(selector).innerHTML, baseline.nodes.get(selector).innerHTML, selector);
  }
  assert.equal(nodes.get("#champion-total").textContent, "200");
  assert.match(nodes.get("#round-selector").innerHTML, /Nov 9<small>Provisional/);
  const detail = nodes.get("#round-detail").innerHTML;
  assert.match(detail, /Provisional: 3 of 5 submitted/);
  for (const player of ["Chris", "Steven"]) {
    const card = detail.split("</article>").find((entry) => entry.includes(`>${player}</span>`));
    assert.match(card, /0 <small>pts \(pending\)/);
    assert.match(card, /class="round-result-rank"><\/span>/);
  }
  assert.match(detail, /390 <small>pts/);
  vm.runInContext("renderChart(getDays())", context);
  assert.equal(nodes.get("#rank-chart").innerHTML, baseline.nodes.get("#rank-chart").innerHTML);
});

test("November 25 Chris note appears only while his score is pending", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(`${ledger}\nscores.find(entry => entry.date === "2026-11-25" && entry.player === "Chris").pending = true;`, { today: "2026-11-25T12:00:00" });
  changeSelect(nodes, "#season-select", "2026-11");
  nodes.get("#round-selector").listeners.click({
    target: { closest: () => ({ dataset: { date: "2026-11-25" } }) }
  });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-11-25"))', context));
  assert.deepEqual(entries.map(({ player, points, pending }) => [player, points, !!pending]), [
    ["Jimmy", 305, false], ["Kasra", 290, false], ["Brady", 250, false],
    ["Steven", 210, false], ["Chris", 0, true]
  ]);
  assert.match(nodes.get("#round-detail").innerHTML, /Provisional: 4 of 5 submitted/);
  assert.match(nodes.get("#round-detail").innerHTML, /Chris said "hell no" and rage-quit Krillion/);
  const standings = vm.runInContext('JSON.stringify(getStandings())', context);
  assert.equal(standings, vm.runInContext('JSON.stringify(getStandings(getSeasonDays().filter(date => date !== "2026-11-25")))', context));
  vm.runInContext('renderRoundDetail("2026-11-24")', context);
  assert.doesNotMatch(nodes.get("#round-detail").innerHTML, /rage-quit Krillion/);
  vm.runInContext('scores.find(entry => entry.date === "2026-11-25" && entry.player === "Chris").pending = false; renderRoundDetail("2026-11-25")', context);
  assert.doesNotMatch(nodes.get("#round-detail").innerHTML, /rage-quit Krillion|Provisional/);
});

test("Krillsgiving shows the Thanksgiving daily winner and both squid parties", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-11-26"));`, { today: "2026-11-26T12:00:00" });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-11-26"))', context));
  assert.deepEqual(entries.map(({ player, points, event }) => [player, points, event || null]), [
    ["Steven", 415, "squid"], ["Kasra", 360, "squid"], ["Jimmy", 250, null],
    ["Brady", 180, null], ["Chris", 0, null]
  ]);
  assert.equal(vm.runInContext('isProvisional("2026-11-25") || isProvisional("2026-11-26")', context), false);
  assert.equal(nodes.get("#krillsgiving").hidden, false);
  assert.equal(nodes.get("#brand-shrimp").hidden, true);
  assert.equal(nodes.get("#brand-krilgrim").hidden, false);
  assert.equal(nodes.get("#krillsgiving-winner").textContent, "Head of the Table: Steven · 415 pts");
  assert.equal(nodes.get("#celebration-announcements").children.length, 1);
  assert.match(nodes.get("#celebration-announcements").children[0].children[1].textContent, /Steven and Kasra/);
  assert.equal(nodes.get("#celebration-particles").children.filter(({ className }) => className === "squid-spotlights").length, 1);
  for (const today of ["2026-11-25T12:00:00", "2026-11-27T12:00:00", "2027-11-26T12:00:00"]) {
    const otherDay = renderPage(ledger, { today }).nodes;
    assert.equal(otherDay.get("#krillsgiving").hidden, true);
    assert.equal(otherDay.get("#brand-shrimp").hidden, false);
    assert.equal(otherDay.get("#brand-krilgrim").hidden, true);
  }
});

test("Krillsgiving supports ties and never names a provisional winner", () => {
  const entries = [
    { date: "2026-11-26", player: "Jimmy", points: 400 },
    { date: "2026-11-26", player: "Steven", points: 400 }
  ];
  const tie = renderPage(`const scores = ${JSON.stringify(entries)};`, { today: "2026-11-26T12:00:00" });
  assert.equal(tie.nodes.get("#krillsgiving-winner").textContent, "Heads of the Table: Steven and Jimmy · 400 pts");
  entries.push({ date: "2026-11-26", player: "Chris", points: 0, pending: true });
  const pending = renderPage(`const scores = ${JSON.stringify(entries)};`, { today: "2026-11-26T12:00:00" });
  assert.equal(pending.nodes.get("#krillsgiving-winner").textContent, "Head of the Table: awaiting finalized scores");
  const empty = renderPage('const scores = [{ date: "2026-11-25", player: "Jimmy", points: 100 }];', { today: "2026-11-26T12:00:00" });
  assert.equal(empty.nodes.get("#krillsgiving-winner").textContent, "Head of the Table: awaiting finalized scores");
});

test("round stays provisional until the last pending entry is resolved", () => {
  const { nodes } = renderPage(partialLedger.replace(
    'player: "Chris", points: 0, pending: true',
    'player: "Chris", points: 410'
  ));
  assert.match(nodes.get("#round-detail").innerHTML, /Provisional: 4 of 5 submitted/);
  assert.equal(nodes.get("#champion-total").textContent, "200");
});

test("removing pending finalizes the round, including confirmed zeros", () => {
  const { nodes, context } = renderPage(partialLedger.replaceAll(", pending: true", ""));
  assert.doesNotMatch(nodes.get("#round-detail").innerHTML, /Provisional|pending/);
  assert.equal(nodes.get("#champion-name").textContent, "Jimmy");
  assert.equal(nodes.get("#champion-total").textContent, "250");
  assert.equal(nodes.get("#champion-season-total").textContent, "495 TOTAL POINTS");
  assert.match(nodes.get("#biggest-score").innerHTML, /Kasra.*390 pts/);
  assert.match(nodes.get("#rank-chart").innerHTML, /Nov 9/);
  assert.equal(vm.runInContext('getStandings().find(({ name }) => name === "Kasra").wins', context), 1);
  assert.equal(vm.runInContext('getStandings().find(({ name }) => name === "Chris").daysPlayed', context), 1);
});

test("invalid pending markers cannot masquerade as confirmed scores", () => {
  for (const entry of [
    '{ date: "2026-11-09", player: "Chris", points: 0, pending: "true" }',
    '{ date: "2026-11-09", player: "Chris", points: 10, pending: true }',
    '{ date: "2026-11-09", player: "Chris", points: 0, pending: true, event: "squid" }'
  ]) {
    assert.throws(() => renderPage(`const scores = [${entry}];`), /ledger could not be loaded/);
  }
});

test("published November 9 ledger counts Chris and Steven's confirmed zero scores", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const context = vm.createContext({});
  vm.runInContext(ledger, context);
  const today = JSON.parse(vm.runInContext(
    'JSON.stringify(scores.filter(({ date }) => date === "2026-11-09"))', context
  ));
  assert.deepEqual(today, [
    { date: "2026-11-09", player: "Brady", points: 360 },
    { date: "2026-11-09", player: "Jimmy", points: 295 },
    { date: "2026-11-09", player: "Kasra", points: 390 },
    { date: "2026-11-09", player: "Chris", points: 0 },
    { date: "2026-11-09", player: "Steven", points: 0 }
  ]);

  const { nodes, context: pageContext } = renderPage(ledger);
  changeSelect(nodes, "#season-select", "2026-11");
  vm.runInContext('renderRoundDetail("2026-11-09")', pageContext);
  const detail = nodes.get("#round-detail").innerHTML;
  assert.doesNotMatch(detail, /Provisional|pending/);
  for (const player of ["Chris", "Steven"]) {
    const card = detail.split("</article>").find((entry) => entry.includes(`>${player}</span>`));
    assert.match(card, /class="round-result-rank">04<\/span>/);
    assert.match(card, /0 <small>pts<\/small>/);
  }
  for (const player of ["Chris", "Steven"]) {
    assert.equal(
      vm.runInContext(`getStandings(getDays().filter((date) => date <= "2026-11-09")).find(({ name }) => name === "${player}").daysPlayed`, pageContext),
      9
    );
  }
});

function changeSelect(nodes, selector, value) {
  const node = nodes.get(selector);
  node.value = value;
  node.listeners.change({ target: node });
}

test("December has four players while November retains Chris and all archived scores", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const december = Array.from({ length: 7 }, (_, index) =>
    ["Steven", "Jimmy", "Kasra", "Brady"].map((player, rank) => ({
      date: `2026-12-${String(index + 7).padStart(2, "0")}`, player, points: 400 - rank * 20
    }))).flat();
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date < "2026-12-07")); scores.push(...${JSON.stringify(december)});`, { today: "2026-12-13T12:00:00" });
  assert.doesNotMatch(nodes.get("#standings-body").innerHTML, />Chris/);
  assert.doesNotMatch(nodes.get("#chart-legend").innerHTML, /Chris/);
  assert.doesNotMatch(nodes.get("#rank-chart").innerHTML, /5TH/);
  assert.match(nodes.get("#weekly-detail").innerHTML, /Week wrapped|7 of 7 rounds complete/);
  assert.equal(vm.runInContext('getStandings().length', context), 4);
  changeSelect(nodes, "#season-select", "2026-11");
  assert.match(nodes.get("#standings-body").innerHTML, />Chris/);
  assert.match(nodes.get("#chart-legend").innerHTML, /Chris/);
  assert.match(nodes.get("#season-select").innerHTML, /November 2026 \(archive\)/);
  assert.equal(vm.runInContext('getStandings().find(({ name }) => name === "Chris").daysPlayed', context), 27);
  assert.equal(vm.runInContext('getDayScores("2026-11-29").length', context), 4);
  changeSelect(nodes, "#season-select", "2026-12");
  vm.runInContext('scores.find(entry => entry.date === "2026-12-13" && entry.player === "Brady").points = 0; scores.find(entry => entry.date === "2026-12-13" && entry.player === "Brady").pending = true; render()', context);
  assert.match(nodes.get("#round-detail").innerHTML, /3 of 4 submitted/);
  assert.doesNotMatch(nodes.get("#weekly-detail").innerHTML, /Week wrapped/);
});

test("November 29 scores are confirmed, with Jimmy's squid party and Chris still ranked", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(ledger, { today: "2026-11-29T12:00:00" });
  changeSelect(nodes, "#season-select", "2026-11");
  nodes.get("#round-selector").listeners.click({
    target: { closest: () => ({ dataset: { date: "2026-11-29" } }) }
  });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-11-29"))', context));
  assert.deepEqual(entries.map(({ player, points, event }) => [player, points, event || null]), [
    ["Jimmy", 360, "squid"], ["Kasra", 320, null], ["Steven", 270, null], ["Brady", 250, null]
  ]);
  assert.match(nodes.get("#standings-body").innerHTML, />Chris/);
  assert.match(nodes.get("#celebration-announcements").children[0].children[1].textContent, /Jimmy · Nov 29/);
});

test("November 30 honors Brady's recorded high and Jimmy's six-squid party", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(ledger, { today: "2026-11-30T12:00:00" });
  changeSelect(nodes, "#season-select", "2026-11");
  nodes.get("#round-selector").listeners.click({
    target: { closest: () => ({ dataset: { date: "2026-11-30" } }) }
  });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-11-30"))', context));
  assert.deepEqual(entries.map(({ player, points, event, squidCount }) => [player, points, event || null, squidCount || null]), [
    ["Brady", 495, null, null], ["Chris", 440, null, null], ["Jimmy", 390, "squid", 6], ["Kasra", 385, null, null], ["Steven", 330, null, null]
  ]);
  assert.equal(nodes.get("#arcade-plaque").hidden, false);
  assert.equal(nodes.get("#arcade-score").textContent, "495 PTS");
  assert.match(nodes.get("#celebration-announcements").children[0].children[2].textContent, /Jimmy: 6 of 7 squids/);
  assert.equal(nodes.get("#celebration-particles").children.filter(({ className }) => className === "celebration-particle squid").length, 42);
  assert.equal(nodes.get("#celebration-particles").children.filter(({ className }) => className === "squid-spotlights").length, 0);
});

test("December 1 starts the reset leaderboard with Kasra at 465", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-12-01"));`, { today: "2026-12-01T12:00:00" });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-12-01"))', context));
  assert.deepEqual(entries.map(({ player, points }) => [player, points]), [
    ["Kasra", 465], ["Steven", 355], ["Jimmy", 270], ["Brady", 190]
  ]);
  assert.equal(nodes.get("#champion-name").textContent, "Kasra");
  assert.equal(nodes.get("#champion-season-total").textContent, "465 TOTAL POINTS");
});

test("December 2 celebrates Brady's upset and gives Jimmy a factual rough-start recap", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-12-02"));`, { today: "2026-12-02T12:00:00" });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-12-02"))', context));
  assert.deepEqual(entries.map(({ player, points, event }) => [player, points, event || null]), [
    ["Brady", 415, "squid"], ["Steven", 365, null], ["Kasra", 355, null], ["Jimmy", 270, null]
  ]);
  assert.equal(nodes.get("#champion-name").textContent, "Kasra");
  assert.equal(nodes.get("#champion-season-total").textContent, "820 TOTAL POINTS");
  const detail = nodes.get("#round-detail").innerHTML;
  assert.match(detail, /Brady came from season place 4 to win the round with 415/);
  assert.match(detail, /Jimmy is exploring the ocean floor: 540 points after 2 rounds, 280 off the lead/);
  assert.match(nodes.get("#celebration-announcements").children[0].children[1].textContent, /Brady · Dec 2/);
  vm.runInContext('renderRoundDetail("2026-12-01")', context);
  assert.match(nodes.get("#round-detail").innerHTML, /Kasra sets the pace/);
  assert.doesNotMatch(nodes.get("#round-detail").innerHTML, /ocean floor|Brady came from/);
});

test("December 3 scores preserve Kasra's lead and celebrate both squid parties", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-12-03"));`, { today: "2026-12-03T12:00:00" });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-12-03"))', context));
  assert.deepEqual(entries.map(({ player, points, event }) => [player, points, event || null]), [
    ["Steven", 470, "squid"], ["Kasra", 415, "squid"], ["Brady", 355, null], ["Jimmy", 320, null]
  ]);
  assert.equal(nodes.get("#champion-name").textContent, "Kasra");
  assert.equal(nodes.get("#champion-season-total").textContent, "1,235 TOTAL POINTS");
  assert.equal(nodes.get("#champion-lead").textContent, "+45 TOTAL PTS AHEAD");
  assert.match(nodes.get("#round-detail").innerHTML, /Jimmy is exploring the ocean floor: 860 points after 3 rounds, 375 off the lead/);
  assert.match(nodes.get("#celebration-announcements").children[0].children[1].textContent, /Steven and Kasra · Dec 3/);
  assert.equal(nodes.get("#celebration-particles").children.filter(({ className }) => className === "squid-spotlights").length, 1);
});

test("December 4 crowns Steven and celebrates his squid party", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-12-04"));`, { today: "2026-12-04T12:00:00" });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-12-04"))', context));
  assert.deepEqual(entries.map(({ player, points, event }) => [player, points, event || null]), [
    ["Steven", 415, "squid"], ["Jimmy", 385, null], ["Brady", 365, null], ["Kasra", 315, null]
  ]);
  assert.equal(nodes.get("#champion-name").textContent, "Steven");
  assert.equal(nodes.get("#champion-season-total").textContent, "1,605 TOTAL POINTS");
  assert.equal(nodes.get("#champion-lead").textContent, "+55 TOTAL PTS AHEAD");
  assert.match(nodes.get("#champion-subtitle").textContent, /Steven takes the crown/);
  assert.match(nodes.get("#celebration-announcements").children[0].children[1].textContent, /Steven · Dec 4/);
});

test("December 5 celebrates matching squid parties and Kasra's return to the lead", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-12-05"));`, { today: "2026-12-05T12:00:00" });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-12-05"))', context));
  assert.deepEqual(entries.map(({ player, points, event }) => [player, points, event || null]), [
    ["Jimmy", 385, "squid"], ["Kasra", 385, "squid"], ["Steven", 315, null], ["Brady", 270, null]
  ]);
  assert.equal(nodes.get("#champion-name").textContent, "Kasra");
  assert.equal(nodes.get("#champion-season-total").textContent, "1,935 TOTAL POINTS");
  assert.equal(nodes.get("#champion-lead").textContent, "+15 TOTAL PTS AHEAD");
  assert.match(nodes.get("#round-detail").innerHTML, /Kasra reclaims the crown after Steven's one-day reign/);
  assert.match(nodes.get("#round-detail").innerHTML, /Twinsies!<\/strong> Jimmy and Kasra matched at 385 pts/);
  assert.match(nodes.get("#celebration-announcements").children[0].children[1].textContent, /Jimmy and Kasra · Dec 5/);
  assert.equal(nodes.get("#celebration-particles").children.filter(({ className }) => className === "squid-spotlights").length, 1);
});

test("December 6 scores extend Kasra's season lead", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-12-06"));`, { today: "2026-12-06T12:00:00" });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-12-06"))', context));
  assert.deepEqual(entries.map(({ player, points }) => [player, points]), [
    ["Kasra", 465], ["Steven", 355], ["Brady", 310], ["Jimmy", 300]
  ]);
  assert.equal(nodes.get("#champion-name").textContent, "Kasra");
  assert.equal(nodes.get("#champion-season-total").textContent, "2,400 TOTAL POINTS");
  assert.equal(nodes.get("#champion-lead").textContent, "+125 TOTAL PTS AHEAD");
});

test("December 7 scores show Kasra and Brady's tie and keep Chris out of December", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-12-07"));`, { today: "2026-12-07T12:00:00" });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-12-07"))', context));
  assert.deepEqual(entries.map(({ player, points, event }) => [player, points, event || null]), [
    ["Steven", 420, null], ["Kasra", 415, "squid"], ["Brady", 415, null], ["Jimmy", 240, null]
  ]);
  assert.equal(nodes.get("#champion-name").textContent, "Kasra");
  assert.equal(nodes.get("#champion-season-total").textContent, "2,815 TOTAL POINTS");
  assert.equal(nodes.get("#champion-lead").textContent, "+120 TOTAL PTS AHEAD");
  assert.match(nodes.get("#round-detail").innerHTML, /Kasra and Brady matched at 415 pts/);
  assert.match(nodes.get("#round-detail").innerHTML, /Chris and the Misplaced Month/);
  assert.match(nodes.get("#round-detail").innerHTML, /November went on an unexpected deep-sea expedition/);
  assert.match(nodes.get("#celebration-announcements").children[0].children[1].textContent, /Kasra · Dec 7/);
  assert.doesNotMatch(nodes.get("#standings-body").innerHTML, />Chris/);
  vm.runInContext('renderRoundDetail("2026-12-06")', context);
  assert.doesNotMatch(nodes.get("#round-detail").innerHTML, /Chris and the Misplaced Month/);
});

test("December 8 scores give Brady the round win while Kasra keeps the season lead", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-12-08"));`, { today: "2026-12-08T12:00:00" });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-12-08"))', context));
  assert.deepEqual(entries.map(({ player, points, event }) => [player, points, event || null]), [
    ["Brady", 390, null], ["Steven", 335, null], ["Kasra", 325, null], ["Jimmy", 305, null]
  ]);
  assert.equal(nodes.get("#champion-name").textContent, "Kasra");
  assert.equal(nodes.get("#champion-season-total").textContent, "3,140 TOTAL POINTS");
  assert.equal(nodes.get("#champion-lead").textContent, "+110 TOTAL PTS AHEAD");
  assert.equal(nodes.get("#celebration-announcements").children.length, 0);
  assert.doesNotMatch(nodes.get("#round-detail").innerHTML, /Chris and the Misplaced Month/);
});

test("December 9 scores give Steven the win and leave Kasra in the lead", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-12-09"));`, { today: "2026-12-09T12:00:00" });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-12-09"))', context));
  assert.deepEqual(entries.map(({ player, points }) => [player, points]), [
    ["Steven", 330], ["Kasra", 325], ["Brady", 310], ["Jimmy", 265]
  ]);
  assert.equal(nodes.get("#champion-name").textContent, "Kasra");
  assert.equal(nodes.get("#champion-season-total").textContent, "3,465 TOTAL POINTS");
  assert.equal(nodes.get("#champion-lead").textContent, "+105 TOTAL PTS AHEAD");
  assert.match(nodes.get("#round-detail").innerHTML, /Another day, another motionless leaderboard/);
  vm.runInContext('renderRoundDetail("2026-12-08")', context);
  assert.match(nodes.get("#round-detail").innerHTML, /Same pecking order, different tide/);
});

test("December 10 records Brady's win and Jimmy's squid party", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-12-10"));`, { today: "2026-12-10T12:00:00" });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-12-10"))', context));
  assert.deepEqual(entries.map(({ player, points, event }) => [player, points, event || null]), [
    ["Brady", 440, null], ["Jimmy", 415, "squid"], ["Steven", 320, null], ["Kasra", 305, null]
  ]);
  assert.equal(nodes.get("#champion-name").textContent, "Kasra");
  assert.equal(nodes.get("#champion-season-total").textContent, "3,770 TOTAL POINTS");
  assert.equal(nodes.get("#champion-lead").textContent, "+90 TOTAL PTS AHEAD");
  assert.match(nodes.get("#celebration-announcements").children[0].children[1].textContent, /Jimmy · Dec 10/);
});

test("December 11 scores tie Kasra and Steven for the season lead", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-12-11"));`, { today: "2026-12-11T12:00:00" });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-12-11"))', context));
  assert.deepEqual(entries.map(({ player, points, event }) => [player, points, event || null]), [
    ["Steven", 415, "squid"], ["Kasra", 325, null], ["Brady", 290, null], ["Jimmy", 260, null]
  ]);
  assert.equal(nodes.get("#champion-name").textContent, "Steven");
  assert.equal(nodes.get("#champion-season-total").textContent, "4,095 TOTAL POINTS");
  assert.equal(nodes.get("#champion-lead").textContent, "ALL TIED UP");
  assert.equal(nodes.get("#champion-subtitle").textContent, "Steven and Kasra are neck and neck.");
  assert.match(nodes.get("#round-detail").innerHTML, /The crown's in a tug-of-war! Steven and Kasra are sharing the season lead/);
  assert.match(nodes.get("#celebration-announcements").children[0].children[1].textContent, /Steven · Dec 11/);
});

test("December 12 scores put Steven five points ahead with a squid party", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-12-12"));`, { today: "2026-12-12T12:00:00" });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-12-12"))', context));
  assert.deepEqual(entries.map(({ player, points, event }) => [player, points, event || null]), [
    ["Steven", 360, "squid"], ["Kasra", 355, null], ["Brady", 310, null], ["Jimmy", 235, null]
  ]);
  assert.equal(nodes.get("#champion-name").textContent, "Steven");
  assert.equal(nodes.get("#champion-season-total").textContent, "4,455 TOTAL POINTS");
  assert.equal(nodes.get("#champion-lead").textContent, "+5 TOTAL PTS AHEAD");
  assert.match(nodes.get("#round-detail").innerHTML, /Steven breaks the tie and takes the crown, 5 points ahead of Kasra\. That's barely enough room for a shrimp between them\./);
  assert.match(nodes.get("#celebration-announcements").children[0].children[1].textContent, /Steven · Dec 12/);
});

test("December 13 restores Kasra's lead and wraps the week with a tie", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-12-13"));`, { today: "2026-12-13T12:00:00" });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-12-13"))', context));
  assert.deepEqual(entries.map(({ player, points, event }) => [player, points, event || null]), [
    ["Jimmy", 420, null], ["Kasra", 365, null], ["Brady", 355, null], ["Steven", 330, "squid"]
  ]);
  assert.equal(nodes.get("#champion-name").textContent, "Kasra");
  assert.equal(nodes.get("#champion-season-total").textContent, "4,815 TOTAL POINTS");
  assert.equal(nodes.get("#champion-lead").textContent, "+30 TOTAL PTS AHEAD");
  assert.match(nodes.get("#celebration-announcements").children[0].children[1].textContent, /Steven · Dec 13/);
  const weeklyDetail = nodes.get("#weekly-detail").innerHTML;
  assert.match(weeklyDetail, /Week wrapped/);
  assert.match(weeklyDetail, /7 of 7 rounds complete/);
  assert.match(weeklyDetail, /Steven<\/strong><span>2,510 pts/);
  assert.match(weeklyDetail, /Brady<\/strong><span>2,510 pts/);
});

test("December 14 extends Kasra's lead with two squid parties", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-12-14"));`, { today: "2026-12-14T12:00:00" });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-12-14"))', context));
  assert.deepEqual(entries.map(({ player, points, event, squidCount }) => [player, points, event || null, squidCount || null]), [
    ["Kasra", 445, "squid", 6], ["Steven", 395, "squid", null], ["Jimmy", 385, null, null], ["Brady", 365, null, null]
  ]);
  assert.equal(nodes.get("#champion-name").textContent, "Kasra");
  assert.equal(nodes.get("#champion-season-total").textContent, "5,260 TOTAL POINTS");
  assert.equal(nodes.get("#champion-lead").textContent, "+80 TOTAL PTS AHEAD");
  assert.match(nodes.get("#celebration-announcements").children[0].children[1].textContent, /Kasra and Steven · Dec 14/);
  assert.equal(nodes.get("#celebration-particles").children.filter(({ className }) => className === "squid-spotlights").length, 1);
});

test("December 15 records Twinsies and keeps Kasra ahead with two squid parties", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-12-15"));`, { today: "2026-12-15T12:00:00" });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-12-15"))', context));
  assert.deepEqual(entries.map(({ player, points, event }) => [player, points, event || null]), [
    ["Jimmy", 360, "squid"], ["Kasra", 360, "squid"], ["Brady", 330, null], ["Steven", 310, null]
  ]);
  assert.equal(nodes.get("#champion-name").textContent, "Kasra");
  assert.equal(nodes.get("#champion-season-total").textContent, "5,620 TOTAL POINTS");
  assert.equal(nodes.get("#champion-lead").textContent, "+130 TOTAL PTS AHEAD");
  assert.match(nodes.get("#round-detail").innerHTML, /Twinsies!<\/strong> Jimmy and Kasra matched at 360 pts/);
  assert.match(nodes.get("#celebration-announcements").children[0].children[1].textContent, /Jimmy and Kasra · Dec 15/);
  assert.equal(nodes.get("#celebration-particles").children.filter(({ className }) => className === "squid-spotlights").length, 1);
});

test("December 16 celebrates Jimmy's perfect squid party and the full round", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-12-16"));`, { today: "2026-12-16T12:00:00" });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-12-16"))', context));
  assert.deepEqual(entries.map(({ player, points, event, squidCount }) => [player, points, event || null, squidCount || null]), [
    ["Jimmy", 420, "squid", 7], ["Brady", 360, "squid", null], ["Steven", 330, "squid", null], ["Kasra", 325, null, null]
  ]);
  assert.equal(nodes.get("#champion-name").textContent, "Kasra");
  assert.equal(nodes.get("#champion-season-total").textContent, "5,945 TOTAL POINTS");
  assert.equal(nodes.get("#champion-lead").textContent, "+125 TOTAL PTS AHEAD");
  assert.match(nodes.get("#round-detail").innerHTML, /7\/7 SQUIDS/);
  assert.match(nodes.get("#celebration-announcements").children[0].children[1].textContent, /Jimmy, Brady, and Steven · Dec 16/);
  assert.match(nodes.get("#celebration-announcements").children[0].children[2].textContent, /Jimmy: 7 of 7 squids/);
  assert.equal(nodes.get("#celebration-particles").children.filter(({ className }) => className === "giant-squid").length, 1);
});

test("December 17 ties Brady and Kasra with all scores confirmed", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const today = "2026-12-17T12:00:00";
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-12-17"));`, { today });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-12-17"))', context));
  assert.deepEqual(entries.map(({ player, points, pending }) => [player, points, !!pending]), [
    ["Kasra", 410, false], ["Brady", 410, false], ["Steven", 385, false], ["Jimmy", 295, false]
  ]);
  assert.doesNotMatch(nodes.get("#round-detail").innerHTML, /Provisional/);
  assert.match(nodes.get("#round-detail").innerHTML, /Twinsies!<\/strong> Kasra and Brady matched at 410 pts/);
  assert.equal(nodes.get("#champion-season-total").textContent, "6,355 TOTAL POINTS");
  assert.equal(nodes.get("#champion-lead").textContent, "+150 TOTAL PTS AHEAD");
});

test("December 18 extends Kasra's lead and celebrates two squid parties", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-12-18"));`, { today: "2026-12-18T12:00:00" });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-12-18"))', context));
  assert.deepEqual(entries.map(({ player, points, event }) => [player, points, event || null]), [
    ["Kasra", 395, "squid"], ["Brady", 360, "squid"], ["Steven", 260, null], ["Jimmy", 130, null]
  ]);
  assert.equal(nodes.get("#champion-name").textContent, "Kasra");
  assert.equal(nodes.get("#champion-season-total").textContent, "6,750 TOTAL POINTS");
  assert.equal(nodes.get("#champion-lead").textContent, "+285 TOTAL PTS AHEAD");
  assert.match(nodes.get("#celebration-announcements").children[0].children[1].textContent, /Kasra and Brady · Dec 18/);
  assert.equal(nodes.get("#celebration-particles").children.filter(({ className }) => className === "squid-spotlights").length, 1);
});

test("December 19 gives Jimmy the win while Kasra keeps the lead", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(`${ledger}\nscores.splice(0, scores.length, ...scores.filter(({ date }) => date <= "2026-12-19"));`, { today: "2026-12-19T12:00:00" });
  const entries = JSON.parse(vm.runInContext('JSON.stringify(getDayScores("2026-12-19"))', context));
  assert.deepEqual(entries.map(({ player, points }) => [player, points]), [
    ["Jimmy", 365], ["Brady", 355], ["Kasra", 350], ["Steven", 310]
  ]);
  assert.equal(nodes.get("#champion-name").textContent, "Kasra");
  assert.equal(nodes.get("#champion-season-total").textContent, "7,100 TOTAL POINTS");
  assert.equal(nodes.get("#champion-lead").textContent, "+325 TOTAL PTS AHEAD");
  assert.equal(nodes.get("#celebration-announcements").children.length, 0);
});

test("a former co-leader breaking a tie reports the actual gap and tied challengers", () => {
  const players = ["Kasra", "Steven", "Jimmy", "Brady"];
  const cases = [
    { after: [11, 10, 10, 0], expected: /Kasra breaks the tie and takes the crown, 1 point ahead of Jimmy and Steven\. That's barely enough room for a shrimp/ },
    { after: [30, 10, 10, 0], expected: /Kasra breaks the tie and takes the crown, 20 points ahead of Jimmy and Steven\. The crew is still circling/ }
  ];
  for (const { after, expected } of cases) {
    const entries = [[100, 100, 100, 20], after].flatMap((points, index) =>
      players.map((player, i) => ({ date: `2026-12-0${index + 1}`, player, points: points[i] })));
    const { nodes } = renderPage(`const scores = ${JSON.stringify(entries)};`);
    assert.match(nodes.get("#round-detail").innerHTML, expected);
    assert.doesNotMatch(nodes.get("#round-detail").innerHTML, /previous management/);
  }
});

test("shared-crown banter stays accurate when the same players remain tied", () => {
  const players = ["Kasra", "Steven", "Jimmy", "Brady"];
  const entries = [
    { date: "2026-12-01", points: [100, 100, 30, 20] },
    { date: "2026-12-02", points: [10, 10, 0, 0] }
  ].flatMap(({ date, points }) => players.map((player, index) => ({ date, player, points: points[index] })));
  const { nodes } = renderPage(`const scores = ${JSON.stringify(entries)};`);
  assert.match(nodes.get("#round-detail").innerHTML, /The crown's in a tug-of-war! Kasra and Steven are sharing the season lead/);
  assert.doesNotMatch(nodes.get("#round-detail").innerHTML, /Same pecking order|takes the season lead/);
});

test("repeated steady standings require consecutive complete rounds and unchanged places", () => {
  const players = ["Kasra", "Steven", "Jimmy", "Brady"];
  const entries = [
    { date: "2026-12-01", points: [400, 300, 200, 100] },
    { date: "2026-12-02", points: [100, 100, 100, 100] },
    { date: "2026-12-03", points: [100, 100, 100, 100] }
  ].flatMap(({ date, points }) => players.map((player, index) => ({ date, player, points: points[index] })));
  const { nodes, context } = renderPage(`const scores = ${JSON.stringify(entries)};`);
  assert.match(nodes.get("#round-detail").innerHTML, /Another day, another motionless leaderboard/);
  vm.runInContext('render();', context);
  assert.match(nodes.get("#round-detail").innerHTML, /Another day, another motionless leaderboard/);
  vm.runInContext('scores.find(entry => entry.date === "2026-12-02" && entry.player === "Brady").points = 0; scores.find(entry => entry.date === "2026-12-02" && entry.player === "Brady").pending = true; render()', context);
  assert.match(nodes.get("#round-detail").innerHTML, /Same pecking order, different tide/);
  assert.doesNotMatch(nodes.get("#round-detail").innerHTML, /Another day, another motionless leaderboard/);
});

test("Chris's December 7 badge remains available in the archive without a score", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes } = renderPage(`${ledger}\nscores.push({ date: "2027-01-01", player: "Jimmy", points: 100 });`);
  changeSelect(nodes, "#season-select", "2026-12");
  nodes.get("#round-selector").listeners.click({
    target: { closest: () => ({ dataset: { date: "2026-12-07" } }) }
  });
  assert.match(nodes.get("#round-detail").innerHTML, /Chris and the Misplaced Month/);
  assert.doesNotMatch(nodes.get("#round-detail").innerHTML, /round-result-name">Chris/);
});

test("quick crown reclaim requires a sole earlier leader and a complete intervening day", () => {
  const players = ["Kasra", "Steven", "Jimmy", "Brady"];
  const makeEntries = (rounds) => rounds.flatMap(({ date, points }) =>
    players.map((player, index) => ({ date, player, points: points[index] })));
  const cases = [
    { earlier: [100, 90, 30, 20], middle: [10, 30, 10, 10], expected: /Kasra reclaims the crown after Steven's one-day reign/ },
    { earlier: [100, 100, 30, 20], middle: [10, 20, 10, 10], expected: /Crown trouble! Kasra takes the season lead/ },
    { earlier: [100, 90, 30, 20], middle: [10, 30, 10, 10], missing: true, expected: /Crown trouble! Kasra takes the season lead/ }
  ];
  for (const { earlier, middle, missing, expected } of cases) {
    let entries = makeEntries([
      { date: "2026-12-01", points: earlier },
      { date: "2026-12-02", points: middle },
      { date: "2026-12-03", points: [40, 10, 10, 10] }
    ]);
    if (missing) entries = entries.filter(({ date, player }) => date !== "2026-12-02" || player !== "Brady");
    const { nodes } = renderPage(`const scores = ${JSON.stringify(entries)};`);
    assert.match(nodes.get("#round-detail").innerHTML, expected);
    if (missing) assert.doesNotMatch(nodes.get("#round-detail").innerHTML, /one-day reign/);
  }
});

test("Twinsies highlights each matching score, including confirmed zeros but not pending placeholders", () => {
  const ledger = `const scores = [
    { date: "2026-12-01", player: "Steven", points: 200 },
    { date: "2026-12-01", player: "Jimmy", points: 200 },
    { date: "2026-12-01", player: "Kasra", points: 0 },
    { date: "2026-12-01", player: "Brady", points: 0 },
    { date: "2026-12-02", player: "Steven", points: 200 },
    { date: "2026-12-02", player: "Jimmy", points: 200 },
    { date: "2026-12-02", player: "Kasra", points: 200 },
    { date: "2026-12-02", player: "Brady", points: 0, pending: true }
  ];`;
  const { nodes, context } = renderPage(ledger);
  assert.match(nodes.get("#round-detail").innerHTML, /Twinsies!<\/strong> Steven, Jimmy, and Kasra matched at 200 pts so far/);
  assert.doesNotMatch(nodes.get("#round-detail").innerHTML, /Brady matched|matched at 0 pts/);
  vm.runInContext('renderRoundDetail("2026-12-01")', context);
  const detail = nodes.get("#round-detail").innerHTML;
  assert.equal((detail.match(/Twinsies!/g) || []).length, 2);
  assert.match(detail, /Steven and Jimmy matched at 200 pts/);
  assert.match(detail, /Kasra and Brady matched at 0 pts/);
  assert.doesNotMatch(detail, /so far/);
  vm.runInContext('scores.find(entry => entry.date === "2026-12-01" && entry.player === "Brady").pending = true; renderRoundDetail("2026-12-01")', context);
  assert.doesNotMatch(nodes.get("#round-detail").innerHTML, /matched at 0 pts/);
});

test("round commentary distinguishes steady places, major climbs, crowns and ties", () => {
  const players = ["Kasra", "Steven", "Jimmy", "Brady"];
  const cases = [
    { before: [400, 300, 200, 100], after: [100, 100, 100, 100], match: /Every season place stayed put/ },
    { before: [100, 90, 80, 70], after: [10, 10, 100, 10], match: /Jimmy came from season place 3 to win the round with 100/ },
    { before: [100, 90, 80, 70], after: [10, 30, 10, 10], match: /Crown trouble! Steven takes the season lead/ },
    { before: [100, 90, 80, 70], after: [10, 20, 10, 10], match: /The crown's in a tug-of-war! Kasra and Steven are sharing the season lead/ },
    { before: [100, 90, 80, 70], after: [100, 10, 30, 10], match: /Jimmy climbs 1 season place/ }
  ];
  for (const { before, after, match } of cases) {
    const entries = [before, after].flatMap((points, index) =>
      players.map((player, i) => ({ date: `2026-12-0${index + 1}`, player, points: points[i] })));
    const { nodes } = renderPage(`const scores = ${JSON.stringify(entries)};`);
    assert.match(nodes.get("#round-detail").innerHTML, match);
    assert.doesNotMatch(nodes.get("#round-detail").innerHTML, /ocean floor/);
  }
});

test("round commentary withholds verdicts for provisional or missing submissions and tied last places", () => {
  const players = ["Kasra", "Steven", "Jimmy", "Brady"];
  const entries = players.map((player, index) => ({ date: "2026-12-01", player, points: 400 - index * 100 }));
  const next = players.map((player) => ({ date: "2026-12-02", player, points: 100 }));
  for (const round of [next.slice(0, -1), next.map((entry, index) => index === 3 ? { ...entry, points: 0, pending: true } : entry)]) {
    const { nodes } = renderPage(`const scores = ${JSON.stringify([...entries, ...round])};`);
    assert.doesNotMatch(nodes.get("#round-detail").innerHTML, /bingo card|Every season place|ocean floor|Crown trouble/);
  }
  const tied = players.map((player, index) => ({ date: "2026-12-02", player, points: [200, 200, 100, 200][index] }));
  const { nodes } = renderPage(`const scores = ${JSON.stringify([...entries, ...tied])};`);
  assert.doesNotMatch(nodes.get("#round-detail").innerHTML, /ocean floor|bingo card/);
});

test("arcade plaque excludes provisional records and remains a historical record if later surpassed", () => {
  const ledger = `const scores = [
    { date: "2026-11-30", player: "Brady", points: 495 },
    { date: "2026-11-30", player: "Jimmy", points: 0, pending: true },
    { date: "2026-12-01", player: "Steven", points: 500 }
  ];`;
  const { nodes, context } = renderPage(ledger);
  assert.equal(nodes.get("#arcade-plaque").hidden, true);
  vm.runInContext('delete scores[1].pending; render()', context);
  assert.equal(nodes.get("#arcade-plaque").hidden, false);
  assert.equal(nodes.get("#arcade-score").textContent, "495 PTS");
  vm.runInContext('scores.push({ date: "2026-11-29", player: "Kasra", points: 500 }); render()', context);
  assert.equal(nodes.get("#arcade-plaque").hidden, true);
});

test("daily chart caps each range at seven finalized rounds and keeps all recaps", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes } = renderPage(`${ledger}
    scores.splice(0, scores.length, ...scores.filter(({ date }) => date >= "2026-11-01" && date <= "2026-11-12"));
  `);
  const chart = () => nodes.get("#rank-chart").innerHTML;
  assert.equal((chart().match(/class="chart-dot"/g) || []).length, 35);
  assert.equal((chart().match(/class="chart-x-label"/g) || []).length, 7);
  assert.match(chart(), /Nov 6/);
  assert.doesNotMatch(chart(), />Nov 5</);
  assert.match(nodes.get("#chart-range").innerHTML, /Latest: Nov 6–12/);
  assert.equal((nodes.get("#round-selector").innerHTML.match(/class="round-button"/g) || []).length, 12);
  const total = nodes.get("#champion-total").textContent;
  changeSelect(nodes, "#chart-range", "1");
  assert.equal((chart().match(/class="chart-dot"/g) || []).length, 25);
  assert.match(chart(), /Nov 1/);
  assert.doesNotMatch(chart(), /Nov 6/);
  assert.equal(nodes.get("#champion-total").textContent, total);
  nodes.get("#chart-legend").listeners.click({
    target: { closest: () => ({ dataset: { player: "Jimmy" } }) }
  });
  assert.match(chart(), /fill="#648b66" style="display:none"/);
  assert.doesNotMatch(chart(), /Nov 6/);
  changeSelect(nodes, "#chart-view", "weekly");
  assert.equal((chart().match(/class="chart-x-label"/g) || []).length, 4);
  assert.equal((chart().match(/class="chart-dot"/g) || []).length, 20);
  assert.equal(nodes.get("#chart-week").hidden, false);
  assert.equal(nodes.get("#chart-range").hidden, true);
  assert.match(chart(), /fill="#648b66" style="display:none"/);
  changeSelect(nodes, "#chart-week", "2026-11-02");
  assert.equal((chart().match(/class="chart-x-label"/g) || []).length, 7);
  assert.equal((chart().match(/class="chart-dot"/g) || []).length, 35);
  changeSelect(nodes, "#chart-view", "daily");
  assert.equal(nodes.get("#chart-week").hidden, true);
  assert.equal(nodes.get("#chart-range").hidden, false);
  assert.doesNotMatch(chart(), /Nov 6/);
});

test("weekly ranks use point totals, shared ties and Monday boundaries, excluding provisional rounds", () => {
  const { nodes, context } = renderPage(`const scores = [
    { date: "2026-11-01", player: "Jimmy", points: 100 },
    { date: "2026-11-02", player: "Jimmy", points: 10 },
    { date: "2026-11-02", player: "Steven", points: 100 },
    { date: "2026-11-08", player: "Jimmy", points: 90 },
    { date: "2026-11-08", player: "Steven", points: 0 },
    { date: "2026-11-08", player: "Kasra", points: 95 },
    { date: "2026-11-09", player: "Jimmy", points: 1 },
    { date: "2026-11-10", player: "Steven", points: 900 },
    { date: "2026-11-10", player: "Jimmy", points: 0, pending: true }
  ];`);
  const periods = JSON.parse(vm.runInContext(
    "JSON.stringify(getWeeklyPeriods(getFinalDays(getSeasonDays())))", context
  ));
  assert.deepEqual(periods.map(({ days }) => days), [
    ["2026-11-01"], ["2026-11-02", "2026-11-08"], ["2026-11-09"]
  ]);
  assert.deepEqual(periods[1].scores, [
    { player: "Steven", points: 100 }, { player: "Jimmy", points: 100 }, { player: "Kasra", points: 95 }
  ]);
  changeSelect(nodes, "#chart-view", "weekly");
  assert.equal(nodes.get("#chart-week").value, "2026-11-02");
  assert.doesNotMatch(nodes.get("#chart-week").innerHTML, /Nov 9/);
  changeSelect(nodes, "#chart-week", "2026-11-02");
  const chart = nodes.get("#rank-chart").innerHTML;
  assert.match(chart, /Jimmy: Nov 2, place 2, 10 points across 1 finalized round/);
  assert.match(chart, /Steven: Nov 2, place 1, 100 points across 1 finalized round/);
  assert.match(chart, /Jimmy: Nov 8, place 1, 100 points across 2 finalized rounds/);
  assert.match(chart, /Steven: Nov 8, place 1, 100 points across 2 finalized rounds/);
  assert.match(chart, /Kasra: Nov 8, place 3, 95 points/);
  assert.doesNotMatch(chart, /900 points|Nov 10/);
});

test("monthly seasons isolate all results and allow archive and current-month navigation", () => {
  const { nodes } = renderPage(`const scores = [
    { date: "2026-11-30", player: "Steven", points: 440, event: "squid" },
    { date: "2026-12-01", player: "Jimmy", points: 100 },
    { date: "2026-12-02", player: "Steven", points: 200 },
    { date: "2026-12-03", player: "Jimmy", points: 0, pending: true }
  ];`);
  assert.equal(nodes.get("#season-select").value, "2026-12");
  assert.match(nodes.get("#season-select").innerHTML, /November 2026 \(archive\)/);
  assert.equal(nodes.get("#champion-name").textContent, "Steven");
  assert.equal(nodes.get("#champion-total").textContent, "200");
  assert.match(nodes.get("#biggest-score").innerHTML, /200 pts/);
  assert.match(nodes.get("#squid-count").innerHTML, /^0 /);
  assert.match(playerRow(nodes.get("#standings-body").innerHTML, "Steven"), /<strong>1<\/strong> win/);
  assert.equal(nodes.get("#days-logged").textContent, "3 DAYS LOGGED");
  assert.doesNotMatch(nodes.get("#round-selector").innerHTML, /Nov 30/);
  changeSelect(nodes, "#chart-view", "weekly");
  assert.doesNotMatch(nodes.get("#rank-chart").innerHTML, /Nov 30|440 points/);
  changeSelect(nodes, "#season-select", "2026-11");
  assert.equal(nodes.get("#champion-total").textContent, "440");
  assert.equal(nodes.get("#champion-name").textContent, "Steven");
  assert.match(nodes.get("#biggest-score").innerHTML, /440 pts/);
  assert.match(nodes.get("#squid-count").innerHTML, /^1 /);
  assert.equal(nodes.get("#round-count").textContent, "1 PERIOD");
  assert.equal(nodes.get("#season-label").textContent, "NOV '26");
  assert.equal(nodes.get("#season-stamp-label").textContent, "ARCHIVED SEASON");
  assert.match(nodes.get("#season-description").textContent, /archived/);
  assert.doesNotMatch(nodes.get("#champion-subtitle").textContent, /today/);
  assert.match(playerRow(nodes.get("#standings-body").innerHTML, "Steven"), /rank-movement new/);
  assert.doesNotMatch(nodes.get("#rank-chart").innerHTML, /Dec/);
  assert.match(nodes.get("#round-selector").innerHTML, /Nov 23–30 · includes month edge/);
  assert.match(nodes.get("#round-detail").innerHTML, /Expand a week and choose a day/);
  assert.equal(nodes.get("#celebration-announcements").children.length, 0);
  nodes.get("#round-selector").listeners.click({
    target: { closest: () => ({ dataset: { date: "2026-11-30" } }) }
  });
  assert.match(nodes.get("#round-detail").innerHTML, /November 30/);
  assert.equal(nodes.get("#celebration-announcements").children.length, 1);
  changeSelect(nodes, "#season-select", "2026-12");
  assert.equal(nodes.get("#champion-total").textContent, "200");
  assert.equal(nodes.get("#season-stamp-label").textContent, "CURRENT SEASON");
  assert.match(nodes.get("#round-detail").innerHTML, /December 3/);
  assert.equal(nodes.get("#celebration-announcements").children.length, 0);
});

test("archived rounds start as weekly summaries and reveal days on demand", () => {
  const entries = [
    ...weeklyLedger(2),
    { date: "2026-12-01", player: "Jimmy", points: 270 },
    { date: "2026-12-01", player: "Steven", points: 355 },
    { date: "2026-12-01", player: "Brady", points: 190 },
    { date: "2026-12-01", player: "Kasra", points: 465 }
  ];
  const { nodes } = renderPage(`const scores = ${JSON.stringify(entries)};`);
  assert.doesNotMatch(nodes.get("#round-selector").innerHTML, /archive-week/);
  changeSelect(nodes, "#season-select", "2026-11");
  const archive = nodes.get("#round-selector").innerHTML;
  assert.match(archive, /<details class="archive-week"/);
  assert.match(archive, /Nov 9–15/);
  assert.match(archive, /Jimmy leads · 200 pts/);
  assert.match(archive, /2 of 7 rounds confirmed/);
  assert.match(archive, /Nov 10/);
  assert.match(nodes.get("#round-detail").innerHTML, /Expand a week and choose a day/);
  nodes.get("#round-selector").listeners.click({
    target: { closest: () => ({ dataset: { date: "2026-11-09" } }) }
  });
  assert.match(nodes.get("#round-selector").innerHTML, /data-week="2026-11-09" open/);
  assert.match(nodes.get("#round-detail").innerHTML, /Monday, November 9/);
});

test("archive absorbs month-edge dates into adjacent weeks without changing weekly standings", () => {
  const ledger = fs.readFileSync(path.join(projectDir, "scores.js"), "utf8");
  const { nodes, context } = renderPage(ledger, { today: "2026-12-01T12:00:00" });
  changeSelect(nodes, "#season-select", "2026-11");
  const archive = nodes.get("#round-selector").innerHTML;
  assert.equal(nodes.get("#round-count").textContent, "4 PERIODS");
  assert.match(archive, /Nov 23–30 · includes month edge/);
  assert.match(archive, /Steven leads · 2,770 pts/);
  assert.match(archive, /5 of 8 rounds confirmed/);
  assert.match(archive, /Nov 1–8 · includes month edge/);
  assert.match(archive, /Steven leads · 2,720 pts/);
  assert.doesNotMatch(archive, /Nov 30 · month edge|Nov 1 · month edge/);
  for (const [date, start] of [["2026-11-30", "2026-11-23"], ["2026-11-01", "2026-11-01"]]) {
    nodes.get("#round-selector").listeners.click({
      target: { closest: () => ({ dataset: { date } }) }
    });
    assert.match(nodes.get("#round-selector").innerHTML, new RegExp(`data-week="${start}" open`));
    assert.match(nodes.get("#round-detail").innerHTML, new RegExp(`November ${Number(date.slice(-2))}`));
  }
  const periods = JSON.parse(vm.runInContext("JSON.stringify(getWeeklyPeriods(getSeasonDays()).map(({ days }) => days))", context));
  assert.deepEqual(periods[0], ["2026-11-01"]);
  assert.deepEqual(periods.at(-1), ["2026-11-30"]);
});

test("archive absorbs longer month edges and preserves sparse and provisional rounds", () => {
  const { nodes } = renderPage(`const scores = [
    { date: "2027-03-22", player: "Jimmy", points: 100 },
    { date: "2027-03-31", player: "Jimmy", points: 0, pending: true },
    { date: "2027-04-01", player: "Jimmy", points: 200 }
  ];`);
  changeSelect(nodes, "#season-select", "2027-03");
  const archive = nodes.get("#round-selector").innerHTML;
  assert.equal(nodes.get("#round-count").textContent, "1 PERIOD");
  assert.match(archive, /Mar 22–31 · includes month edge/);
  assert.match(archive, /Jimmy leads · 100 pts/);
  assert.match(archive, /0 of 10 rounds confirmed/);
  assert.match(archive, /Mar 31<small>Provisional/);
  assert.doesNotMatch(archive, /Apr 1/);
  nodes.get("#round-selector").listeners.click({
    target: { closest: () => ({ dataset: { date: "2027-03-31" } }) }
  });
  assert.match(nodes.get("#round-selector").innerHTML, /data-week="2027-03-22" open/);
  assert.match(nodes.get("#round-detail").innerHTML, /March 31/);
});

test("a new month with only provisional scores does not inherit an archived crown or highlights", () => {
  const { nodes } = renderPage(`const scores = [
    { date: "2026-11-30", player: "Steven", points: 440, event: "squid" },
    { date: "2026-12-01", player: "Jimmy", points: 0, pending: true }
  ];`);
  assert.equal(nodes.get("#champion-name").textContent, "Nobody");
  assert.equal(nodes.get("#champion-total").textContent, "—");
  assert.equal(nodes.get("#champion-season-total").textContent, "— TOTAL POINTS");
  assert.equal(nodes.get("#champion-lead").textContent, "NO SCORES YET");
  assert.doesNotMatch(nodes.get("#standings-body").innerHTML, /champion-crown/);
  assert.match(nodes.get("#biggest-score").innerHTML, /no scores yet/);
  assert.match(nodes.get("#most-wins").innerHTML, /no wins yet/);
  assert.match(nodes.get("#squid-count").innerHTML, /^0 /);
  assert.match(nodes.get("#chart-description").textContent, /No finalized rounds/);
  assert.equal(nodes.get("#chart-range").disabled, true);
  assert.doesNotMatch(nodes.get("#rank-chart").innerHTML, /class="chart-dot"/);
  changeSelect(nodes, "#chart-view", "weekly");
  assert.doesNotMatch(nodes.get("#rank-chart").innerHTML, /class="chart-dot"/);
  changeSelect(nodes, "#season-select", "2026-11");
  assert.equal(nodes.get("#champion-total").textContent, "440");
});

test("daily ranges remain capped for a full month and handle empty data", () => {
  const { nodes, context } = renderPage(`const scores = Array.from({ length: 31 }, (_, index) => ({
    date: "2026-12-" + String(index + 1).padStart(2, "0"), player: "Jimmy", points: 100
  }));`);
  const ranges = JSON.parse(vm.runInContext(
    "JSON.stringify(getDailyRanges(getFinalDays(getSeasonDays())))", context
  ));
  assert.deepEqual(ranges.map((range) => range.length), [7, 7, 7, 7, 3]);
  assert.equal(new Set(ranges.flat()).size, 31);
  changeSelect(nodes, "#chart-range", "4");
  assert.equal((nodes.get("#rank-chart").innerHTML.match(/class="chart-dot"/g) || []).length, 3);
  changeSelect(nodes, "#chart-view", "weekly");
  assert.equal((nodes.get("#rank-chart").innerHTML.match(/class="chart-dot"/g) || []).length, 4);
  const empty = renderPage("const scores = [];").nodes;
  assert.equal(empty.get("#season-select").disabled, true);
  assert.equal(empty.get("#season-label").textContent, "NO SEASON");
  assert.match(empty.get("#round-detail").innerHTML, /No rounds published/);
  assert.match(empty.get("#chart-description").textContent, /No finalized rounds/);
});

function weeklyLedger(rounds = 7) {
  const players = ["Jimmy", "Steven", "Kasra", "Chris", "Brady"];
  return Array.from({ length: rounds }, (_, index) => players.map((player, playerIndex) => ({
    date: `2026-11-${String(index + 9).padStart(2, "0")}`,
    player,
    points: 100 - playerIndex * 10,
    ...(index === 0 && player === "Jimmy" ? { event: "krillion" } : {}),
    ...(index === 1 && player === "Steven" ? { event: "squid" } : {})
  }))).flat();
}

test("Saturday report is live, summarizes only this week and compares season ranks to before Monday", () => {
  const previous = ["Jimmy", "Steven", "Kasra", "Chris", "Brady"].map((player, index) => ({
    date: "2026-11-08", player, points: [0, 20, 15, 10, 5][index]
  }));
  const { nodes } = renderPage(`const scores = ${JSON.stringify([...previous, ...weeklyLedger(6)])};`);
  const detail = nodes.get("#weekly-detail").innerHTML;
  assert.match(detail, /Weekend watch — week in progress/);
  assert.match(detail, /Jimmy leads the week by 60 points/);
  assert.match(detail, /1 round still needs confirmation/);
  assert.match(detail, /6 of 7 rounds complete/);
  assert.match(detail, /Place after each round/);
  assert.match(detail, /Mon 9/);
  assert.match(detail, /Sat 14/);
  assert.match(detail, /600 pts/);
  assert.match(detail, /Jimmy<\/strong><span>600 pts · 6 daily wins/);
  assert.match(detail, /100 pts/);
  assert.match(detail, /1 squid party · 1 Krillion catch/);
  assert.match(detail, /Jimmy: up 4 places/);
  assert.match(detail, /Steven: down 1 place/);
  assert.equal(nodes.get("#weekly-celebration").hidden, true);
  assert.equal(nodes.get("#week-select").value, "2026-11-09");
  const seasonTotal = nodes.get("#champion-total").textContent;
  changeSelect(nodes, "#week-select", "2026-11-02");
  assert.match(nodes.get("#weekly-detail").innerHTML, /Steven leads the week by 5 points/);
  assert.match(nodes.get("#weekly-detail").innerHTML, /Missing rounds: Nov 2/);
  assert.doesNotMatch(nodes.get("#weekly-detail").innerHTML, /600 pts/);
  assert.equal(nodes.get("#champion-total").textContent, seasonTotal);
  assert.equal(nodes.get("#weekly-celebration").hidden, true);
});

test("Sunday wraps complete weeks, handles tied crowns and wins, and celebrates only once per page", () => {
  const entries = weeklyLedger().map((entry) => entry.player === "Steven" ? { ...entry, points: 100 } : entry);
  entries.find(({ date, player }) => date === "2026-11-15" && player === "Steven").event = "squid";
  const { nodes, context, timers } = renderPage(`const scores = ${JSON.stringify(entries)};`, { reducedMotion: true });
  const detail = nodes.get("#weekly-detail").innerHTML;
  assert.match(detail, /Week wrapped/);
  assert.match(detail, /Jimmy and Steven share the weekly crown at 700 points/);
  assert.match(detail, /7 of 7 rounds complete/);
  assert.equal((detail.match(/PLACE 1/g) || []).length, 2);
  assert.match(detail, /MOST DAILY WINS<\/small><strong>Jimmy and Steven/);
  assert.match(detail, /Kasra<\/strong><span>560 pts/);
  assert.doesNotMatch(detail, /SO FAR|still need/);
  assert.equal(nodes.get("#weekly-celebration").hidden, false);
  assert.match(nodes.get("#weekly-celebration").textContent, /Jimmy and Steven share/);
  assert.equal(nodes.get("#celebration-announcements").children.length, 1);
  assert.equal(nodes.get("#celebration-particles").children.length, 0);
  assert.equal(timers.size, 2);
  for (const timer of [...timers.values()]) timer.callback();
  assert.equal(nodes.get("#weekly-celebration").hidden, true);
  vm.runInContext("renderWeeklyReport(getSeasonDays())", context);
  assert.equal(nodes.get("#weekly-celebration").hidden, true);
  assert.equal(timers.size, 0);
});

test("missing dates, missing player submissions and provisional Sunday prevent a weekly wrap", () => {
  const entries = weeklyLedger();
  const variants = [
    { entries: entries.filter(({ date }) => date !== "2026-11-11"), notice: /Missing rounds: Nov 11/ },
    { entries: entries.filter(({ date, player }) => date !== "2026-11-11" || player !== "Chris"), notice: /Missing player submissions: Nov 11/ },
    { entries: entries.map((entry) => entry.date === "2026-11-15" && entry.player === "Jimmy"
      ? { ...entry, points: 0, pending: true }
      : entry.date === "2026-11-15" && entry.player === "Steven" ? { ...entry, points: 900, event: "squid" } : entry),
      notice: /Provisional rounds excluded: Nov 15/ }
  ];
  for (const variant of variants) {
    const { nodes } = renderPage(`const scores = ${JSON.stringify(variant.entries)};`);
    const detail = nodes.get("#weekly-detail").innerHTML;
    assert.match(detail, /Week incomplete/);
    assert.match(detail, /6 of 7 rounds complete/);
    assert.match(detail, variant.notice);
    assert.doesNotMatch(detail, /wins the week|Week wrapped|900 pts/);
    assert.equal(nodes.get("#weekly-celebration").hidden, true);
  }
  const resolved = variants[2].entries.map(({ pending, ...entry }) => entry);
  const { nodes } = renderPage(`const scores = ${JSON.stringify(resolved)};`);
  assert.match(nodes.get("#weekly-detail").innerHTML, /Steven wins the week by 840 points/);
  assert.match(nodes.get("#weekly-detail").innerHTML, /900 pts/);
  assert.equal(nodes.get("#weekly-celebration").hidden, false);
});

test("month-edge reports stay partial and archive navigation never celebrates older weeks", () => {
  const entries = weeklyLedger().map((entry) => ({
    ...entry, date: entry.date === "2026-11-09" ? "2026-11-30"
      : `2026-12-${String(Number(entry.date.slice(-2)) - 9).padStart(2, "0")}`
  })).filter(({ date, player }) => date < "2026-12-01" || player !== "Chris");
  const { nodes } = renderPage(`const scores = ${JSON.stringify([...weeklyLedger(), ...entries])};`);
  assert.equal(nodes.get("#week-select").value, "2026-11-30");
  assert.match(nodes.get("#weekly-detail").innerHTML, /Partial week — month boundary/);
  assert.match(nodes.get("#weekly-detail").innerHTML, /6 of 6 rounds complete/);
  assert.match(nodes.get("#weekly-detail").innerHTML, /Jimmy<\/strong><span>600 pts/);
  assert.equal(nodes.get("#weekly-celebration").hidden, true);
  changeSelect(nodes, "#season-select", "2026-11");
  assert.match(nodes.get("#weekly-detail").innerHTML, /1 of 1 rounds complete/);
  assert.match(nodes.get("#weekly-detail").innerHTML, /100 pts/);
  changeSelect(nodes, "#week-select", "2026-11-09");
  assert.match(nodes.get("#weekly-detail").innerHTML, /Week wrapped/);
  assert.equal(nodes.get("#weekly-celebration").hidden, true);
  changeSelect(nodes, "#season-select", "2026-12");
  assert.equal(nodes.get("#week-select").value, "2026-11-30");
  assert.match(nodes.get("#weekly-detail").innerHTML, /600 pts/);
  assert.equal(nodes.get("#weekly-celebration").hidden, true);
});

test("weekly reports handle empty and entirely provisional data without inventing awards", () => {
  const empty = renderPage("const scores = [];").nodes;
  assert.equal(empty.get("#week-select").disabled, true);
  assert.match(empty.get("#weekly-detail").innerHTML, /No weekly scores/);
  assert.equal(empty.get("#weekly-celebration").hidden, true);
  const entries = weeklyLedger(1).map(({ event, ...entry }) => ({ ...entry, points: 0, pending: true }));
  const { nodes } = renderPage(`const scores = ${JSON.stringify(entries)};`);
  const detail = nodes.get("#weekly-detail").innerHTML;
  assert.match(detail, /waiting for finalized scores/);
  assert.match(detail, /No wins yet|No scores yet/);
  assert.doesNotMatch(detail, /PLACE 1|wins the week/);
  assert.equal(nodes.get("#weekly-celebration").hidden, true);
});

test("announcer recap stays under 60 words and distinguishes a tight live race from a wrapped finish", () => {
  for (const rounds of [6, 7]) {
    const entries = weeklyLedger(rounds).map((entry) =>
      entry.player === "Steven" ? { ...entry, points: 99 } : entry);
    const previous = entries.filter(({ date }) => date === "2026-11-09")
      .map((entry) => ({ ...entry, date: "2026-11-08" }));
    const { nodes, context } = renderPage(`const scores = ${JSON.stringify([...previous, ...entries])};`);
    const copy = JSON.parse(vm.runInContext(
      "JSON.stringify(getWeekAnnouncement(getWeekReview(getWeeklyPeriods(getSeasonDays()).slice(-1)[0], getSeasonDays())))",
      context
    ));
    assert.ok(`${copy.headline} ${copy.commentary}`.split(/\s+/).length <= 60);
    assert.match(copy.commentary, /The season order hasn't budged/);
    if (rounds === 6) {
      assert.equal(copy.headline, "Jimmy holds the lead!");
      assert.match(copy.commentary, /Just 6 points of breathing room/);
      assert.match(copy.commentary, /Sunday's still in play/);
      assert.doesNotMatch(copy.commentary, /next week|photo finish/);
    } else {
      assert.equal(copy.headline, "Jimmy takes the week!");
      assert.match(copy.commentary, /Just 7 points.*photo finish/);
      assert.match(copy.commentary, /Who's stealing the crown next week/);
      assert.doesNotMatch(copy.commentary, /could flip this|Sunday's still in play/);
    }
    const detail = nodes.get("#weekly-detail").innerHTML;
    const scorecard = detail.indexOf('<details class="weekly-scorecard">');
    assert.ok(scorecard > detail.indexOf('class="weekly-announcer"'));
    assert.ok(scorecard < detail.indexOf('class="weekly-podium"'));
    assert.doesNotMatch(detail, /<details[^>]*\bopen\b/);
  }
});

test("announcer reflects actual season movement, ties and incomplete weeks without calling a false winner", () => {
  const previous = ["Jimmy", "Steven", "Kasra", "Chris", "Brady"].map((player, index) => ({
    date: "2026-11-08", player, points: [0, 20, 15, 10, 5][index]
  }));
  const entries = weeklyLedger();
  const cases = [
    { entries: [...previous, ...entries], headline: /Jimmy takes the week!/, commentary: /Jimmy climbs 4 places/ },
    { entries: entries.map((entry) => entry.player === "Steven" ? { ...entry, points: 100 } : entry),
      headline: /Jimmy and Steven: a shared crown!/, commentary: /No daylight between them/ },
    { entries: entries.filter(({ date }) => date !== "2026-11-11"),
      headline: /Jimmy holds the lead!/, commentary: /No final crown yet/ }
  ];
  for (const scenario of cases) {
    const { context } = renderPage(`const scores = ${JSON.stringify(scenario.entries)};`);
    const copy = JSON.parse(vm.runInContext(
      "JSON.stringify(getWeekAnnouncement(getWeekReview(getWeeklyPeriods(getSeasonDays()).slice(-1)[0], getSeasonDays())))",
      context
    ));
    assert.match(copy.headline, scenario.headline);
    assert.match(copy.commentary, scenario.commentary);
    assert.ok(`${copy.headline} ${copy.commentary}`.split(/\s+/).length <= 60);
    if (scenario.commentary.source.includes("No final")) {
      assert.doesNotMatch(copy.headline, /takes the week|shared crown/);
      assert.doesNotMatch(copy.commentary, /next week/);
    }
  }
});
