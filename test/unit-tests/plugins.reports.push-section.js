require("should");
var countlyCommon = require("../../api/lib/countly.common.js");
var reports = require("../../plugins/reports/api/reports.js");

// Over a multi-day period, unique metrics (users, paying users, push enabled users) are
// summed from daily buckets and then capped by the weekly or monthly bucket for the same
// days, because one user active on 7 days is 7 in the daily sum but 1 in the week.
// The emailed report did that for the current period of all three metrics, but for the
// previous period only for users and paying users. Previous push enabled users stayed a
// sum of daily uniques, so a flat week was reported as a large drop.
describe("reports, session data for unique metrics over a multi-day period", function() {
    var savedPeriodObj;

    before(function() {
        savedPeriodObj = countlyCommon.periodObj;
    });

    after(function() {
        countlyCommon.periodObj = savedPeriodObj;
    });

    var currentDays = ["2026.12.8", "2026.12.9", "2026.12.10", "2026.12.11", "2026.12.12", "2026.12.13", "2026.12.14"];
    var previousDays = ["2026.12.1", "2026.12.2", "2026.12.3", "2026.12.4", "2026.12.5", "2026.12.6", "2026.12.7"];

    // what countlyCommon builds for the period 8-14 Dec 2026 in UTC, written out so the
    // test does not depend on the day it runs. Countly weeks are ceil(day of year / 7):
    // w48 is 26 Nov - 2 Dec, w49 3-9 Dec, w50 10-16 Dec, so each week of the comparison
    // straddles two week buckets
    var periodObj = {
        isSpecialPeriod: true,
        currentPeriodArr: currentDays,
        previousPeriodArr: previousDays,
        uniquePeriodArr: currentDays,
        uniquePeriodCheckArr: ["2026.w49", "2026.w50"],
        previousUniquePeriodArr: previousDays,
        previousUniquePeriodCheckArr: ["2026.w48", "2026.w49"]
    };

    /**
     * Session data in the shape fetch.getTimeObj returns: daily buckets under year.month,
     * weekly buckets under the year
     * @param {object} currentDay - values for each day of the current period
     * @param {object} previousDay - values for each day of the previous period
     * @param {Array<object>} weeks - unique values for weeks 48, 49 and 50
     * @returns {object} session db
     */
    function sessionDb(currentDay, previousDay, weeks) {
        var db = {2026: {12: {}, w48: Object.assign({}, weeks[0]), w49: Object.assign({}, weeks[1]), w50: Object.assign({}, weeks[2])}};
        currentDays.forEach(function(day) {
            db[2026][12][day.split(".")[2]] = Object.assign({}, currentDay);
        });
        previousDays.forEach(function(day) {
            db[2026][12][day.split(".")[2]] = Object.assign({}, previousDay);
        });
        return db;
    }

    beforeEach(function() {
        countlyCommon.periodObj = periodObj;
    });

    describe("two identical weeks", function() {
        // every day: 200 sessions, 10 new, 120 users, 5 paying, 100 push enabled.
        // each week bucket holds 150 distinct users, 6 paying, 75 push enabled, so each
        // period is capped at two buckets: 300 users, 12 paying, 150 push enabled
        var day = {t: 200, n: 10, u: 120, d: 6000, e: 400, p: 5, m: 100};
        var week = {u: 150, p: 6, m: 75};
        var result;

        beforeEach(function() {
            result = reports.getSessionData(sessionDb(day, day, [week, week, week]), {}, {});
        });

        it("caps previous push enabled users by the previous weeks, as it does for the current ones", function() {
            // daily sum 7 * 100 = 700, more than the 75 + 75 distinct users the weeks hold
            result.messaging_users.total.should.equal(150);
            result.messaging_users["prev-total"].should.equal(150);
        });

        it("reports no change for push enabled users when nothing changed", function() {
            // (150 - 150) / 150 = 0%. Uncapped it was (150 - 700) / 700 = -78.6%
            result.messaging_users.change.should.equal("0%");
            result.messaging_users.trend.should.equal("u");
        });

        it("treats users and paying users the same way (unchanged)", function() {
            result.total_users.total.should.equal(300);
            result.total_users["prev-total"].should.equal(300);
            result.total_users.change.should.equal("0%");
            result.paying_users.total.should.equal(12);
            result.paying_users["prev-total"].should.equal(12);
            result.paying_users.change.should.equal("0%");
        });

        it("agrees with the dashboard totals for the same data", function() {
            var dashboard = countlyCommon.getDashboardData(sessionDb(day, day, [week, week, week]), ["t", "u", "p", "m"], ["u", "p", "m"], null, null, periodObj);
            result.messaging_users.total.should.equal(dashboard.m.total);
            result.messaging_users["prev-total"].should.equal(dashboard.m["prev-total"]);
            result.messaging_users.change.should.equal(dashboard.m.change);
            result.total_users["prev-total"].should.equal(dashboard.u["prev-total"]);
            result.paying_users["prev-total"].should.equal(dashboard.p["prev-total"]);
        });
    });

    describe("weeks of different size", function() {
        it("caps the previous period by its own weeks, not the current ones", function() {
            // same 100 push enabled users a day. w48 holds 45, w49 75, w50 75: previous is
            // capped at 45 + 75 = 120, current at 75 + 75 = 150. (150 - 120) / 120 = 25%
            var day = {t: 200, n: 10, u: 120, d: 6000, e: 400, p: 5, m: 100};
            var result = reports.getSessionData(sessionDb(day, day, [{u: 150, p: 6, m: 45}, {u: 150, p: 6, m: 75}, {u: 150, p: 6, m: 75}]), {}, {});

            result.messaging_users.total.should.equal(150);
            result.messaging_users["prev-total"].should.equal(120);
            result.messaging_users.change.should.equal("25%");
            result.messaging_users.trend.should.equal("u");
        });
    });

    describe("previous daily sum already below the week bucket", function() {
        it("keeps the daily sum, the cap only lowers", function() {
            // previous: 10 push enabled users a day, 7 * 10 = 70 < 75 + 75 in the week
            // buckets, so 70 stays. current: 700 capped to 150. (150 - 70) / 70 = 114.3%
            var current = {t: 200, n: 10, u: 120, d: 6000, e: 400, p: 5, m: 100};
            var previous = {t: 200, n: 10, u: 120, d: 6000, e: 400, p: 5, m: 10};
            var week = {u: 150, p: 6, m: 75};
            var result = reports.getSessionData(sessionDb(current, previous, [week, week, week]), {}, {});

            result.messaging_users.total.should.equal(150);
            result.messaging_users["prev-total"].should.equal(70);
            result.messaging_users.change.should.equal("114.3%");
            result.messaging_users.trend.should.equal("u");
        });
    });
});

// The report only gets a push section (push enabled users, sent, opened, actioned) when
// the app has push credentials. It looked for them in app.gcm and app.apn. The push plugin
// keeps them in plugins.push.<platform> (a for Android, i for iOS, h for Huawei), each with
// the _id of the stored credentials, and empties the platform when they are removed.
describe("reports, which apps get a push section", function() {
    var cases = [
        {name: "no push config", app: {}, expected: false},
        {name: "push config without credentials", app: {plugins: {push: {}}}, expected: false},
        {name: "credentials removed (platforms emptied)", app: {plugins: {push: {a: {}, i: {}, h: {}}}}, expected: false},
        {name: "only rate and test settings", app: {plugins: {push: {rate: {rate: 10}, test: {uids: "1"}}}}, expected: false},
        {name: "Android credentials", app: {plugins: {push: {a: {_id: "c1", type: "fcm"}}}}, expected: true},
        {name: "iOS credentials", app: {plugins: {push: {i: {_id: "c2", type: "apn_token"}}}}, expected: true},
        {name: "Huawei credentials", app: {plugins: {push: {h: {_id: "c3", type: "hms"}}}}, expected: true},
        {name: "older gcm field", app: {gcm: {key: "k"}}, expected: true},
        {name: "older apn field", app: {apn: {universal: "u"}}, expected: true},
        {name: "older fields left empty", app: {gcm: {}, apn: {}}, expected: false}
    ];

    cases.forEach(function(c) {
        it(c.name + ": " + c.expected, function() {
            reports.hasPushCredentials(c.app).should.equal(c.expected);
        });
    });

    it("is what both report paths check", function() {
        // the event fetch and the push enabled users row used to test app.gcm and app.apn
        // inline; both now go through the helper
        var src = require("fs").readFileSync(require("path").join(__dirname, "../../plugins/reports/api/reports.js"), "utf8");
        src.split("hasPushCredentials(params.app)").length.should.equal(2);
        src.split("hasPushCredentials(apps[i])").length.should.equal(2);
    });
});
