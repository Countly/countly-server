var should = require("should");
var common = require("../../api/utils/common.js");
var commonLib = require("../../plugins/alerts/api/parts/common-lib.js");
var crashesModule = require("../../plugins/alerts/api/alertModules/crashes.js");

// "crashes/errors per session" is crashes divided by sessions. It must not be the
// number of crash-free sessions (crfses, crnfses), which falls when crashes rise.
describe("alerts: crashes per session", function() {
    var APP_ID = "5f0c0d0e0f1a2b3c4d5e6f01";
    var DATE = new Date(Date.UTC(2026, 9, 15, 12, 0, 0));
    var FATAL = "fatal crashes/errors per session";
    var NONFATAL = "non-fatal crashes/errors per session";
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
     * Run one crash alert.
     * @param {object} fields - alert fields that differ from a daily "fatal crashes per session, more than 1" alert
     * @returns {Promise<object|undefined>} what the alert was triggered with, undefined if it stayed silent
     */
    async function runAlert(fields) {
        var triggered = [];
        var finished = 0;
        common.db = {
            collection: function(name) {
                return {
                    find: function(query) {
                        name.should.equal("crashdata");
                        return {
                            toArray: function() {
                                return Promise.resolve(query._id.$in.map(id => docs[id]).filter(Boolean));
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
        await crashesModule.check({
            alert: Object.assign({_id: "alert1", alertDataSubType: FATAL, period: "daily", compareType: compare.MORE_THAN, compareValue: "1"}, fields),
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

    /**
     * Store the counters of October 15, 2026, and optionally of the day before.
     * @param {object} day - counters of the day
     * @param {object=} dayBefore - counters of the day before
     */
    function store(day, dayBefore) {
        docs = {};
        docs[APP_ID + "_2026:10"] = {d: {14: dayBefore, 15: day}};
    }

    it("stays silent for an app without crashes", async function() {
        store({cr_s: 600, crfses: 500, crnfses: 500});
        should.not.exist(await runAlert());
        should.not.exist(await runAlert({alertDataSubType: NONFATAL}));
        should.not.exist(await runAlert({compareValue: "0"}));
    });

    it("divides crashes of the chosen kind by sessions", async function() {
        store({cr_s: 1000, crf: 20, crnf: 1500, crfses: 980, crnfses: 100});
        (await runAlert({compareValue: "0.01"})).metricValue.should.equal(0.02);
        should.not.exist(await runAlert({compareValue: "0.02"}));
        (await runAlert({alertDataSubType: NONFATAL})).metricValue.should.equal(1.5);
    });

    it("fires when crashes rise and not when traffic does", async function() {
        store({cr_s: 1000, crf: 100, crfses: 900}, {cr_s: 1000, crf: 20, crfses: 980});
        var result = await runAlert({compareType: compare.INCREASED_BY, compareValue: "50"});
        result.metricValueBefore.should.equal(0.02);
        result.metricValue.should.equal(0.1);
        should.not.exist(await runAlert({compareType: compare.DECREASED_BY, compareValue: "5"}));
        // twice the sessions and twice the crashes
        store({cr_s: 2000, crf: 40, crfses: 1960}, {cr_s: 1000, crf: 20, crfses: 980});
        should.not.exist(await runAlert({compareType: compare.INCREASED_BY, compareValue: "50"}));
    });

    it("adds up the chosen versions before dividing", async function() {
        docs = {};
        docs["any**1:0**" + APP_ID + "_2026:10"] = {d: {15: {cr_s: 10, crf: 10}}};
        docs["any**2:0**" + APP_ID + "_2026:10"] = {d: {15: {cr_s: 90}}};
        docs[APP_ID + "_2026:10"] = {d: {15: {cr_s: 500, crf: 400}}};
        (await runAlert({filterValue: ["1:0", "2:0"], compareValue: "0"})).metricValue.should.equal(0.1);
        should.not.exist(await runAlert({filterValue: ["2:0"], compareValue: "0"}));
    });

    it("reads the hour and the month it is asked for", async function() {
        docs = {};
        docs[APP_ID + "_2026:9"] = {d: {15: {cr_s: 100, crf: 1}}};
        docs[APP_ID + "_2026:10"] = {d: {3: {cr_s: 40}, 14: {cr_s: 50, crf: 25}, 15: {cr_s: 10, crf: 5, 12: {cr_s: 4, crf: 1}}}};
        // as stored: the year has unique users only
        docs[APP_ID + "_2026:0"] = {d: {cr_u: 60, 9: {cr_u: 40}, 10: {cr_u: 50}, w42: {cr_u: 9}}};
        (await runAlert({period: "hourly", compareValue: "0"})).metricValue.should.equal(0.25);
        (await runAlert({period: "daily", compareValue: "0"})).metricValue.should.equal(0.5);
        (await runAlert({period: "monthly", compareValue: "0"})).metricValue.should.equal(0.3);
        // 1 of 100 in September to 30 of 100 in October
        var result = await runAlert({period: "monthly", compareType: compare.INCREASED_BY, compareValue: "50"});
        [result.metricValueBefore, result.metricValue].should.eql([0.01, 0.3]);
    });

    it("has no value without a session", async function() {
        store({crf: 3});
        should.not.exist(await runAlert({compareValue: "0"}));
        store({cr_s: 0, crf: 3});
        should.not.exist(await runAlert({compareValue: "0"}));
        docs = {};
        should.not.exist(await runAlert({compareValue: "0"}));
    });

    it("counts crashes, in a month too", async function() {
        store({cr_s: 1000, crf: 20, crnf: 30}, {cr_s: 1000, crf: 4});
        (await runAlert({alertDataSubType: "# of crashes/errors"})).metricValue.should.equal(50);
        (await runAlert({alertDataSubType: "# of crashes/errors", period: "monthly"})).metricValue.should.equal(54);
    });
});
