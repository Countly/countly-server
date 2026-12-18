require("should");
var fs = require("fs");
var path = require("path");
var countlyCommon = require("../../api/lib/countly.common.js");

// getPercentChange gives the change and trend arrow shown next to dashboard totals and in
// emailed reports. A metric that fell to zero (say 120 sessions last week, 0 this week) used
// to come out as "∞" with a down arrow. The change is (0 - 120) / 120 = -100%, so that is what
// should be shown. (The crashes view writes "∞" for a rise from zero and "-∞" for a fall.)
describe("countlyCommon.getPercentChange", function() {
    // expected values worked by hand: (current - previous) / previous * 100, one decimal,
    // trailing ".0" dropped
    var cases = [
        {previous: 120, current: 0, percent: "-100%", trend: "d"},
        {previous: 3, current: 0, percent: "-100%", trend: "d"},
        {previous: 100, current: 50, percent: "-50%", trend: "d"},
        {previous: 80, current: 100, percent: "25%", trend: "u"},
        {previous: 3, current: 2, percent: "-33.3%", trend: "d"},
        // no previous value: the change is undefined, kept as "NA"
        {previous: 0, current: 0, percent: "NA", trend: "u"},
        {previous: 0, current: 5, percent: "NA", trend: "u"}
    ];

    describe("api copy", function() {
        cases.forEach(function(c) {
            it(c.previous + " -> " + c.current + " is " + c.percent + " " + c.trend, function() {
                countlyCommon.getPercentChange(c.previous, c.current).should.eql({percent: c.percent, trend: c.trend});
            });
        });

        it("gives the same answer when the zero arrives as a string", function() {
            // "0" is not === 0, so it already went through the formula and came out as -100%
            countlyCommon.getPercentChange(120, "0").should.eql({percent: "-100%", trend: "d"});
        });

        it("reports a metric that fell to zero as -100% in dashboard data", function() {
            // previous day: 120 sessions, 40 new, 90 users; current day: nothing recorded
            var data = {2026: {12: {14: {t: 120, n: 40, u: 90}}}};
            var periodObj = {isSpecialPeriod: false, activePeriod: "2026.12.15", previousPeriod: "2026.12.14"};
            var result = countlyCommon.getDashboardData(data, ["t", "n", "u"], ["u"], null, null, periodObj);
            ["t", "n", "u"].forEach(function(prop) {
                result[prop].total.should.equal(0);
                result[prop].change.should.equal("-100%");
                result[prop].trend.should.equal("d");
            });
            result.t["prev-total"].should.equal(120);
        });
    });

    // the browser has its own copy of the function, which the dashboards built in the
    // browser use; it parses its inputs as numbers first
    describe("frontend copy", function() {
        var src = fs.readFileSync(path.join(__dirname, "../../frontend/express/public/javascripts/countly/countly.common.js"), "utf8");

        /**
         * Lift a countlyCommon method out of the frontend source and make it callable
         * @param {string} name - method name
         * @param {object} self - object passed in as countlyCommon
         * @returns {Function} the extracted function
         */
        function lift(name, self) {
            var marker = "countlyCommon." + name + " = function";
            var at = src.indexOf(marker);
            if (at === -1) {
                throw new Error("could not find " + marker + "; if it moved, update this test rather than deleting it");
            }
            var open = src.indexOf("{", at);
            var depth = 0;
            for (var i = open; i < src.length; i++) {
                if (src[i] === "{") {
                    depth++;
                }
                else if (src[i] === "}") {
                    depth--;
                    if (depth === 0) {
                        /*eslint-disable no-new-func*/
                        return new Function("countlyCommon", "return " + src.slice(at + marker.length - "function".length, i + 1) + ";")(self);
                        /*eslint-enable no-new-func*/
                    }
                }
            }
            throw new Error("unbalanced braces after " + marker);
        }

        var frontendCommon = {};
        frontendCommon.getShortNumber = lift("getShortNumber", frontendCommon);
        frontendCommon.getPercentChange = lift("getPercentChange", frontendCommon);

        cases.forEach(function(c) {
            it(c.previous + " -> " + c.current + " is " + c.percent + " " + c.trend, function() {
                frontendCommon.getPercentChange(c.previous, c.current).should.eql({percent: c.percent, trend: c.trend});
            });
        });

        it("treats string inputs the same way", function() {
            frontendCommon.getPercentChange("120", "0").should.eql({percent: "-100%", trend: "d"});
        });
    });
});
