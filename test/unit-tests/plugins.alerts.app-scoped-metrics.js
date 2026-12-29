var should = require("should");
var common = require("../../api/utils/common.js");
var commonLib = require("../../plugins/alerts/api/parts/common-lib.js");
var sessionsModule = require("../../plugins/alerts/api/alertModules/sessions.js");
var usersModule = require("../../plugins/alerts/api/alertModules/users.js");
var revenueModule = require("../../plugins/alerts/api/alertModules/revenue.js");

// Session, user and revenue alerts read the `users` collection, which holds one
// document per app per month (split further by a device-id postfix). An alert
// must count only its own app's documents, never those of every app on the server.
describe("alerts: session and user metrics are read per app", function() {
    var APP_A = "5f0c0d0e0f1a2b3c4d5e6f01";
    var APP_B = "5f0c0d0e0f1a2b3c4d5e6f02";
    var DATE = new Date(Date.UTC(2026, 9, 15, 12, 0, 0));
    var MONTH = "2026:10";
    var docs = [
        {_id: APP_A + "_2026:10_a", m: MONTH, a: APP_A, d: {15: {t: 3, u: 2, n: 1, p: 1}}},
        {_id: APP_A + "_2026:10_b", m: MONTH, a: APP_A, d: {15: {t: 4, u: 3, n: 2, p: 1}}},
        {_id: APP_B + "_2026:10_a", m: MONTH, a: APP_B, d: {15: {t: 100, u: 50, n: 40, p: 30}}}
    ];
    var savedDb;
    var savedTrigger;
    var triggered;
    var queries;

    /**
     * Whether a document matches an equality-only filter.
     * @param {object} doc - document
     * @param {object} query - filter
     * @returns {boolean} true on a match
     */
    function matches(doc, query) {
        return Object.keys(query).every(function(key) {
            return doc[key] === query[key];
        });
    }

    before(function() {
        savedDb = common.db;
        savedTrigger = commonLib.trigger;
        common.db = {
            collection: function(name) {
                return {
                    find: function(query) {
                        queries.push({collection: name, query: query});
                        return {
                            toArray: function() {
                                return Promise.resolve(name === "users" ? docs.filter(function(doc) {
                                    return matches(doc, query);
                                }) : []);
                            }
                        };
                    }
                };
            }
        };
        commonLib.trigger = function(result) {
            triggered.push(result);
            return Promise.resolve();
        };
    });

    after(function() {
        common.db = savedDb;
        commonLib.trigger = savedTrigger;
    });

    beforeEach(function() {
        triggered = [];
        queries = [];
    });

    /**
     * Run an alert check that triggers on any positive value, and return the value it saw.
     * @param {object} mod - alert module
     * @param {string} subType - alertDataSubType
     * @returns {Promise<number|undefined>} metric value, undefined when not triggered
     */
    function valueSeenBy(mod, subType) {
        var alert = {_id: "alert1", alertDataSubType: subType, period: "daily", compareType: commonLib.COMPARE_TYPE_ENUM.MORE_THAN, compareValue: "0"};
        var app = {
            _id: {
                toString: function() {
                    return APP_A;
                }
            },
            timezone: "UTC"
        };
        return mod.check({alert: alert, app: app, done: function() {}, scheduledTo: DATE}).then(function() {
            return triggered.length ? triggered[0].metricValue : undefined;
        });
    }

    it("counts only the alert app's sessions", function() {
        return valueSeenBy(sessionsModule, "# of sessions").then(function(value) {
            should(value).equal(7);
            queries.forEach(function(q) {
                q.query.should.have.property("a", APP_A);
            });
        });
    });

    it("averages session duration over the alert app's sessions only", function() {
        docs[0].d[15].d = 7 * 60;
        docs[2].d[15].d = 10000 * 60;
        return valueSeenBy(sessionsModule, "average session duration").then(function(value) {
            delete docs[0].d[15].d;
            delete docs[2].d[15].d;
            should(value).equal(1);
        });
    });

    it("counts only the alert app's users", function() {
        return valueSeenBy(usersModule, "# of users").then(function(value) {
            should(value).equal(5);
        });
    });

    it("counts only the alert app's new users", function() {
        return valueSeenBy(usersModule, "# of new users").then(function(value) {
            should(value).equal(3);
        });
    });

    it("scopes the shared user metric reader that revenue alerts reuse", function() {
        return usersModule.getUserMetricByDate({_id: APP_A, timezone: "UTC"}, "p", DATE, "daily").then(function(value) {
            should(value).equal(2);
            queries.length.should.equal(1);
            queries[0].query.should.eql({m: MONTH, a: APP_A});
        });
    });

    it("counts only the alert app's paying users in a revenue alert", function() {
        return valueSeenBy(revenueModule, "# of paying users").then(function(value) {
            should(value).equal(2);
        });
    });
});

// `u` of a day counts a person once for that day, so a person active on 20 days is in 20
// daily values. The unique count of a month is in the year document (m: "2026:0") under
// d.<month>.u, split over several documents by device id like the month documents.
describe("alerts: monthly users are the month's unique users", function() {
    var APP_A = "5f0c0d0e0f1a2b3c4d5e6f01";
    var APP_B = "5f0c0d0e0f1a2b3c4d5e6f02";
    var APP_NO_YEAR = "5f0c0d0e0f1a2b3c4d5e6f03";
    var JANUARY = new Date(Date.UTC(2026, 0, 31, 23, 59, 0));
    var OCTOBER = new Date(Date.UTC(2026, 9, 31, 23, 59, 0));
    var MORE = commonLib.COMPARE_TYPE_ENUM.MORE_THAN;
    var INCREASED = commonLib.COMPARE_TYPE_ENUM.INCREASED_BY;
    var savedDb;
    var savedTrigger;
    var triggered;
    var collections;

    /**
     * The `d` of a month document with the same values on every day of a range.
     * @param {number} first - first day
     * @param {number} last - last day
     * @param {object} values - values of each day
     * @returns {object} d
     */
    function sameEveryDay(first, last, values) {
        var d = {};
        for (var i = first; i <= last; i++) {
            d[i] = Object.assign({}, values);
        }
        return d;
    }

    before(function() {
        savedDb = common.db;
        savedTrigger = commonLib.trigger;
        collections = {
            users: [
                // October: 100 people (60 + 40), each active on the same 20 days. 5 are new every day.
                {m: "2026:10", a: APP_A, d: sameEveryDay(11, 30, {u: 60, n: 3})},
                {m: "2026:10", a: APP_A, d: sameEveryDay(11, 30, {u: 40, n: 2})},
                // January: 100 people on 20 days. December before it: 50 people on 10 days.
                {m: "2026:1", a: APP_A, d: sameEveryDay(11, 30, {u: 100})},
                {m: "2025:12", a: APP_A, d: sameEveryDay(13, 22, {u: 50})},
                {m: "2026:0", a: APP_A, d: {u: 170, 1: {u: 70}, 9: {u: 11}, 10: {u: 60}, 12: {u: 7}}},
                {m: "2026:0", a: APP_A, d: {u: 130, 1: {u: 30}, 9: {u: 12}, 10: {u: 40}, 12: {u: 6}}},
                {m: "2025:0", a: APP_A, d: {u: 90, 1: {u: 9}, 12: {u: 50}}},
                // another app on the same server
                {m: "2026:10", a: APP_B, d: sameEveryDay(11, 30, {u: 5000, n: 5000})},
                {m: "2026:0", a: APP_B, d: {u: 9000, 1: {u: 5000}, 10: {u: 5000}}},
                {m: "2025:0", a: APP_B, d: {u: 9000, 12: {u: 5000}}},
                // an app without a year document
                {m: "2026:10", a: APP_NO_YEAR, d: sameEveryDay(11, 30, {u: 100})}
            ],
            // $50 on each of the 20 days: $1,000
            events_data: [
                {m: "2026:10", a: APP_A, e: "purchase", s: "no-segment", d: sameEveryDay(11, 30, {c: 5, s: 50})}
            ]
        };
        common.db = {
            collection: function(name) {
                return {
                    find: function(query) {
                        return {
                            toArray: function() {
                                return Promise.resolve(collections[name].filter(function(doc) {
                                    return Object.keys(query).every(function(key) {
                                        return query[key].$in ? query[key].$in.includes(doc[key]) : doc[key] === query[key];
                                    });
                                }));
                            }
                        };
                    }
                };
            }
        };
        commonLib.trigger = function(result) {
            triggered.push(result);
            return Promise.resolve();
        };
    });

    after(function() {
        common.db = savedDb;
        commonLib.trigger = savedTrigger;
    });

    beforeEach(function() {
        triggered = [];
    });

    /**
     * Run an alert check and return what it triggered with.
     * @param {object} mod - alert module
     * @param {string} subType - alertDataSubType
     * @param {string} compareType - comparison
     * @param {string} compareValue - threshold
     * @param {Date} date - date the job is scheduled to
     * @param {string=} period - alert period, monthly by default
     * @returns {Promise<object|undefined>} the triggered result, undefined when not triggered
     */
    function check(mod, subType, compareType, compareValue, date, period) {
        var alert = {_id: "alert1", alertDataSubType: subType, period: period || "monthly", compareType: compareType, compareValue: compareValue};
        var app = {_id: APP_A, timezone: "UTC", plugins: {revenue: {iap_events: ["purchase"]}}};
        return mod.check({alert: alert, app: app, done: function() {}, scheduledTo: date}).then(function() {
            return triggered[0];
        });
    }

    it("counts 100 people active on 20 days as 100 users", async function() {
        var result = await check(usersModule, "# of users", MORE, "99", OCTOBER);
        should(result).be.ok();
        result.metricValue.should.equal(100);
    });

    it("stays silent for more than 1000 users when the month had 100", async function() {
        should(await check(usersModule, "# of users", MORE, "1000", OCTOBER)).equal(undefined);
    });

    it("compares January with December of the year before", async function() {
        // 50 -> 100 users is +100%
        var result = await check(usersModule, "# of users", INCREASED, "100", JANUARY);
        should(result).be.ok();
        result.metricValue.should.equal(100);
        result.metricValueBefore.should.equal(50);
        triggered = [];
        should(await check(usersModule, "# of users", INCREASED, "101", JANUARY)).equal(undefined);
    });

    it("divides monthly revenue by the month's unique users", async function() {
        // $1,000 / 100 users
        var result = await check(revenueModule, "average revenue per user", MORE, "0", OCTOBER);
        should(result).be.ok();
        result.metricValue.should.equal(10);
    });

    it("has no value when the app has no year document", async function() {
        should(await usersModule.getUserMetricByDate({_id: APP_NO_YEAR, timezone: "UTC"}, "u", OCTOBER, "monthly")).equal(undefined);
    });

    it("still adds up new users, who are new on one day only", async function() {
        // (3 + 2) * 20 days
        var result = await check(usersModule, "# of new users", MORE, "0", OCTOBER);
        result.metricValue.should.equal(100);
    });

    it("still reads a daily alert from its own day", async function() {
        var day = new Date(Date.UTC(2026, 9, 20, 23, 59, 0));
        var result = await check(usersModule, "# of users", MORE, "0", day, "daily");
        result.metricValue.should.equal(100);
        triggered = [];
        should(await check(usersModule, "# of users", MORE, "0", OCTOBER, "daily")).equal(undefined);
    });
});
