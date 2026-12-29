var should = require("should");
var crypto = require("crypto");
var common = require("../../api/utils/common.js");
var commonLib = require("../../plugins/alerts/api/parts/common-lib.js");
var viewsModule = require("../../plugins/alerts/api/alertModules/views.js");

// "bounce rate" is the share of the visits that started on a view and ended there,
// in percent, as in the views table. It must not be the number of bounces.
describe("alerts: bounce rate of a view", function() {
    var APP_ID = "5f0c0d0e0f1a2b3c4d5e6f01";
    var VIEW_ID = "5f0c0d0e0f1a2b3c4d5e6f0a";
    var COLLECTION = "app_viewdata" + crypto.createHash("sha1").update(APP_ID).digest("hex");
    var DATE = new Date(Date.UTC(2026, 9, 15, 12, 0, 0));
    var compare = commonLib.COMPARE_TYPE_ENUM;
    var savedDb;
    var savedTrigger;
    var docs;

    before(function() {
        savedDb = common.db;
        savedTrigger = commonLib.trigger;
    });

    after(function() {
        common.db = savedDb;
        commonLib.trigger = savedTrigger;
    });

    /**
     * Run one alert on the view.
     * @param {object} fields - alert fields that differ from a daily "bounce rate" alert
     * @returns {Promise<object|undefined>} what the alert was triggered with, undefined if it stayed silent
     */
    async function runAlert(fields) {
        var triggered = [];
        var finished = 0;
        common.db = {
            collection: function(name) {
                return {
                    findOne: function(query) {
                        return Promise.resolve(name === COLLECTION && query.vw.toString() === VIEW_ID ? docs[query.m] : null);
                    }
                };
            }
        };
        commonLib.trigger = function(result) {
            triggered.push(result);
            return Promise.resolve();
        };
        await viewsModule.check({
            alert: Object.assign({_id: "alert1", alertDataSubType: "bounce rate", alertDataSubType2: VIEW_ID, period: "daily", compareType: compare.MORE_THAN, compareValue: "50"}, fields),
            app: {_id: APP_ID, timezone: "UTC"},
            done: function() {
                finished++;
            },
            scheduledTo: DATE
        });
        finished.should.equal(1);
        triggered.length.should.be.belowOrEqual(1);
        return triggered[0];
    }

    it("stays silent for 80 bounces in 1,000 visits", async function() {
        docs = {"2026:10": {d: {15: {t: 1500, s: 1000, b: 80}}}};
        should.not.exist(await runAlert());
        (await runAlert({compareValue: "7"})).metricValue.should.equal(8);
    });

    it("fires for 9 bounces in 10 visits", async function() {
        docs = {"2026:10": {d: {15: {t: 12, s: 10, b: 9}}}};
        (await runAlert()).metricValue.should.equal(90);
    });

    it("reads the hour and the month it is asked for", async function() {
        docs = {
            "2026:10": {d: {15: {s: 4, b: 4, 12: {s: 5, b: 3}}}},
            "2026:0": {d: {10: {s: 20, b: 15}}}
        };
        (await runAlert({period: "hourly"})).metricValue.should.equal(60);
        (await runAlert({period: "daily"})).metricValue.should.equal(100);
        (await runAlert({period: "monthly"})).metricValue.should.equal(75);
    });

    it("has no rate when no visit started on the view", async function() {
        docs = {"2026:10": {d: {15: {t: 40, b: 2}, 14: {s: 10, b: 5}}}};
        should.not.exist(await runAlert({compareValue: "0"}));
        docs = {"2026:10": {d: {15: {t: 40, s: 0, b: 2}}}};
        should.not.exist(await runAlert({compareValue: "0"}));
    });

    it("never goes above 100", async function() {
        docs = {"2026:10": {d: {15: {s: 3, b: 4}}}};
        should.not.exist(await runAlert({compareValue: "100"}));
        (await runAlert()).metricValue.should.equal(100);
    });

    it("compares rates, not traffic, with the period before", async function() {
        // twice the visits, the same 40%
        docs = {"2026:10": {d: {14: {s: 100, b: 40}, 15: {s: 200, b: 80}}}};
        should.not.exist(await runAlert({compareType: compare.INCREASED_BY, compareValue: "50"}));
        // the same 30 bounces, but in a third of the visits: 20% to 60%
        docs = {"2026:10": {d: {14: {s: 150, b: 30}, 15: {s: 50, b: 30}}}};
        var result = await runAlert({compareType: compare.INCREASED_BY, compareValue: "50"});
        result.metricValueBefore.should.equal(20);
        result.metricValue.should.equal(60);
        // 60% to 30%, with more bounces than before
        docs = {"2026:10": {d: {14: {s: 10, b: 6}, 15: {s: 100, b: 30}}}};
        (await runAlert({compareType: compare.DECREASED_BY, compareValue: "50"})).metricValue.should.equal(30);
    });

    it("leaves the number of page views as it was", async function() {
        docs = {"2026:10": {d: {15: {t: 1500, s: 1000, b: 80}}}};
        (await runAlert({alertDataSubType: "# of page views"})).metricValue.should.equal(1500);
    });
});
