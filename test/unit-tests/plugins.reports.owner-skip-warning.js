require("should");
var path = require("path");
var logModule = require("../../api/utils/log.js");
var plugins = require("../../plugins/pluginManager.js");

// A scheduled report whose creator was removed, or lost access to the apps it
// covers or to the dashboard it renders, is not sent (reports.ownerMayStillSend).
// That skip is logged as a warning naming the report, so it does not stop without
// a trace.
describe("reports, a skipped send is logged as a warning", function() {
    var REPORTS = path.resolve(__dirname, "../../plugins/reports/api/reports.js");
    var APP = "aaaaaaaaaaaaaaaaaaaaaaaa";
    var originalWarn, originalModule, originalLevel, reports, warnings;

    before(function() {
        // the logger keeps the console.warn it was created with, so the module is
        // loaded fresh with a recording one and put back afterwards
        originalWarn = console.warn;
        originalModule = require.cache[REPORTS];
        originalLevel = logModule.getLevel("reports:reports");
        warnings = [];
        console.warn = function() {
            warnings.push(Array.prototype.join.call(arguments, " "));
        };
        delete require.cache[REPORTS];
        reports = require(REPORTS);
        logModule.setLevel("reports:reports", "warn");
    });

    after(function() {
        console.warn = originalWarn;
        logModule.setLevel("reports:reports", originalLevel);
        if (originalModule) {
            require.cache[REPORTS] = originalModule;
        }
        else {
            delete require.cache[REPORTS];
        }
    });

    beforeEach(function() {
        warnings = [];
    });

    /**
     * A db whose members collection holds the given member
     * @param {object|null} member - member findOne returns
     * @returns {object} db stub
     */
    function db(member) {
        return {
            ObjectID: function(id) {
                return id;
            },
            collection: function() {
                return {
                    findOne: function(query, cb) {
                        cb(null, member);
                    }
                };
            }
        };
    }

    /**
     * Run ownerMayStillSend
     * @param {object|null} member - the report's creator as stored
     * @param {object} report - the stored report, a core one by default
     * @returns {Promise<boolean>} whether the report may be sent
     */
    function maySend(member, report) {
        return new Promise(function(resolve) {
            reports.ownerMayStillSend(db(member), report || {_id: "r1", user: "m1", apps: [APP]}, resolve);
        });
    }

    it("warns when the creator no longer exists", async function() {
        (await maySend(null)).should.equal(false);
        warnings.length.should.equal(1);
        warnings[0].should.containEql("Report r1");
        warnings[0].should.containEql("no longer exists");
    });

    it("warns when the creator lost access to the report's apps", async function() {
        var member = {_id: "m1", permission: {_: {a: [], u: []}, c: {}, r: {}, u: {}, d: {}}};
        (await maySend(member)).should.equal(false);
        warnings.length.should.equal(1);
        warnings[0].should.containEql("Report r1");
        warnings[0].should.containEql("no longer has access to the apps");
    });

    it("does not warn when the creator may still read the apps", async function() {
        var member = {_id: "m1", global_admin: true};
        (await maySend(member)).should.equal(true);
        warnings.length.should.equal(0);
    });

    describe("for a report on a dashboard", function() {
        var OWNER = {_id: "m1", permission: {_: {a: [], u: []}, c: {}, r: {}, u: {}, d: {}}};
        var originalDispatch, asked, answer;

        /**
         * A stored dashboards report
         * @returns {object} report
         */
        function dashboardReport() {
            return {_id: "r2", user: "m1", report_type: "dashboards", dashboards: "d1", enabled: true};
        }

        before(function() {
            // stands in for the dashboards plugin, which answers on the report
            originalDispatch = plugins.dispatch;
            plugins.dispatch = function(event, ob, cb) {
                asked.push({event: event, member: ob.params.member, dashboards: ob.report.dashboards});
                if (typeof answer !== "undefined") {
                    ob.report.authorized = answer;
                }
                cb();
            };
        });

        after(function() {
            plugins.dispatch = originalDispatch;
        });

        beforeEach(function() {
            asked = [];
            answer = undefined;
        });

        it("sends while the creator may view the dashboard, and leaves the report as it is", async function() {
            answer = true;
            var report = dashboardReport();
            (await maySend(OWNER, report)).should.equal(true);
            asked.should.eql([{event: "/report/authorize", member: OWNER, dashboards: "d1"}]);
            warnings.length.should.equal(0);
            report.should.eql(dashboardReport());
        });

        it("skips with a warning once the creator may not view it, and leaves the report as it is", async function() {
            answer = false;
            var report = dashboardReport();
            (await maySend(OWNER, report)).should.equal(false);
            asked.length.should.equal(1);
            warnings.length.should.equal(1);
            warnings[0].should.containEql("Report r2");
            warnings[0].should.containEql("dashboards");
            report.should.eql(dashboardReport());
        });

        it("skips when no plugin answers, whatever the stored report holds", async function() {
            var report = Object.assign(dashboardReport(), {authorized: true});
            (await maySend(OWNER, report)).should.equal(false);
            warnings.length.should.equal(1);
        });

        it("does not ask about a core report", async function() {
            (await maySend({_id: "m1", global_admin: true})).should.equal(true);
            asked.length.should.equal(0);
        });
    });
});
