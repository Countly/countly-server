require("should");
var fs = require("fs");
var path = require("path");
var moment = require("moment-timezone");
var _ = require("underscore");
var countlyCommon = require("../../api/lib/countly.common.js");

// For "in the last N weeks / months / years" the period object compares the current period
// with a previous one. The distance back was worked out from the time elapsed since the start
// of the period plus one day, a fractional number of days. The server copy let moment round it,
// so from noon onwards the previous period started and ended one day too early (on 29 December
// at 15:00, 1months was compared with 1 to 29 November, and 30 November was in neither period).
// The browser copy passed the plain number to subtract(), which reads it as milliseconds, so the
// "previous" period was the current one moved back by a single day.
// The previous period must have as many whole days as the current one and end the day before
// the current one starts, whatever the time of day.
describe("previous period of the last N weeks, months and years", function() {
    var realNow = moment.now;

    afterEach(function() {
        moment.now = realNow;
        moment.tz.setDefault();
        countlyCommon.setTimezone("UTC");
        countlyCommon.setPeriod("30days");
    });

    var TIMES = ["00:30", "09:00", "15:00", "23:30"];

    // all dates written by hand; first and last day of each period and its length in days
    var cases = [
        {tz: "UTC", day: "2026-12-29", period: "1months", current: ["2026.12.1", "2026.12.29", 29], previous: ["2026.11.2", "2026.11.30", 29]},
        // 29 Dec 2026 is a Tuesday, weeks start on Sunday 27 Dec
        {tz: "UTC", day: "2026-12-29", period: "1weeks", current: ["2026.12.27", "2026.12.29", 3], previous: ["2026.12.24", "2026.12.26", 3]},
        {tz: "UTC", day: "2026-12-29", period: "2weeks", current: ["2026.12.20", "2026.12.29", 10], previous: ["2026.12.10", "2026.12.19", 10]},
        {tz: "UTC", day: "2026-12-29", period: "3months", current: ["2026.10.1", "2026.12.29", 90], previous: ["2026.7.3", "2026.9.30", 90]},
        // 1 Jan to 29 Dec 2026 is 363 days; 2025 has 365, so the previous one starts on 3 Jan 2025
        {tz: "UTC", day: "2026-12-29", period: "1years", current: ["2026.1.1", "2026.12.29", 363], previous: ["2025.1.3", "2025.12.31", 363]},
        // both of New York's 2026 clock changes are inside the period
        {tz: "America/New_York", day: "2026-12-29", period: "1years", current: ["2026.1.1", "2026.12.29", 363], previous: ["2025.1.3", "2025.12.31", 363]},
        // Berlin's clocks went back on 25 Oct 2026
        {tz: "Europe/Berlin", day: "2026-11-10", period: "2months", current: ["2026.10.1", "2026.11.10", 41], previous: ["2026.8.21", "2026.9.30", 41]},
        // Berlin's clocks went forward on 29 Mar 2026
        {tz: "Europe/Berlin", day: "2026-03-31", period: "1months", current: ["2026.3.1", "2026.3.31", 31], previous: ["2026.1.29", "2026.2.28", 31]},
        // Sydney's clocks went back on 5 Apr 2026, a Sunday, the first day of this week
        {tz: "Australia/Sydney", day: "2026-04-08", period: "1weeks", current: ["2026.4.5", "2026.4.8", 4], previous: ["2026.4.1", "2026.4.4", 4]}
    ];

    /**
     * Expand a uniqueMap-like object into the list of days it covers
     * @param {object} map - {year: {month: {wN: {day: {}}}}}
     * @returns {Array} days as YYYY.M.D, in order
     */
    function daysInMap(map) {
        var days = [];
        Object.keys(map).sort(function(a, b) {
            return a - b;
        }).forEach(function(y) {
            var months = Object.keys(map[y]).length ? Object.keys(map[y]) : ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"];
            months.sort(function(a, b) {
                return a - b;
            }).forEach(function(m) {
                var inMonth = [];
                var weeks = map[y][m] ? Object.keys(map[y][m]) : [];
                if (weeks.length) {
                    weeks.forEach(function(w) {
                        Object.keys(map[y][m][w]).forEach(function(d) {
                            inMonth.push(+d);
                        });
                    });
                }
                else {
                    for (var d = 1; d <= moment.utc([+y, m - 1]).daysInMonth(); d++) {
                        inMonth.push(d);
                    }
                }
                inMonth.sort(function(a, b) {
                    return a - b;
                }).forEach(function(d) {
                    days.push(y + "." + m + "." + d);
                });
            });
        });
        return days;
    }

    /**
     * Check one period object against the expected first and last days
     * @param {object} obj - period object
     * @param {object} c - case
     */
    function check(obj, c) {
        obj.currentPeriodArr.length.should.equal(c.current[2]);
        obj.currentPeriodArr[0].should.equal(c.current[0]);
        obj.currentPeriodArr[obj.currentPeriodArr.length - 1].should.equal(c.current[1]);

        obj.previousPeriodArr.length.should.equal(c.previous[2]);
        obj.previousPeriodArr[0].should.equal(c.previous[0]);
        obj.previousPeriodArr[obj.previousPeriodArr.length - 1].should.equal(c.previous[1]);
        // no day repeated or skipped
        for (var i = 1; i < obj.previousPeriodArr.length; i++) {
            moment.utc(obj.previousPeriodArr[i], "YYYY.M.D").diff(moment.utc(obj.previousPeriodArr[i - 1], "YYYY.M.D"), "days").should.equal(1);
        }

        daysInMap(obj.uniquePrevMap).should.eql(obj.previousPeriodArr);
    }

    /**
     * Fix the clock at a local time in a timezone
     * @param {string} tz - timezone
     * @param {string} day - YYYY-MM-DD
     * @param {string} time - HH:mm
     */
    function setClock(tz, day, time) {
        var ts = moment.tz(day + " " + time, "YYYY-MM-DD HH:mm", tz).valueOf();
        moment.now = function() {
            return ts;
        };
    }

    describe("api copy", function() {
        cases.forEach(function(c) {
            TIMES.forEach(function(time) {
                it(c.period + " on " + c.day + " " + time + " " + c.tz, function() {
                    setClock(c.tz, c.day, time);
                    countlyCommon.setTimezone(c.tz);
                    check(countlyCommon.calculatePeriodObject(c.period), c);
                });
            });
        });

        // with exclude_current_day the period ends yesterday, so the previous one is one day shorter
        TIMES.forEach(function(time) {
            it("1months with exclude_current_day on 2026-12-29 " + time, function() {
                setClock("UTC", "2026-12-29", time);
                countlyCommon.setTimezone("UTC");
                check(countlyCommon.calculatePeriodObject({period: "1months", exclude_current_day: true}), {
                    current: ["2026.12.1", "2026.12.28", 28],
                    previous: ["2026.11.3", "2026.11.30", 28]
                });
            });

            it("1years with exclude_current_day on 2026-03-01 " + time + " Europe/Berlin", function() {
                setClock("Europe/Berlin", "2026-03-01", time);
                countlyCommon.setTimezone("Europe/Berlin");
                // 1 Jan to 28 Feb 2026 is 59 days; previous ends 31 Dec 2025 and starts 3 Nov 2025
                check(countlyCommon.calculatePeriodObject({period: "1years", exclude_current_day: true}), {
                    current: ["2026.1.1", "2026.2.28", 59],
                    previous: ["2025.11.3", "2025.12.31", 59]
                });
            });
        });
    });

    // the browser has its own copy, a function nested inside the countlyCommon closure
    describe("frontend copy", function() {
        var src = fs.readFileSync(path.join(__dirname, "../../frontend/express/public/javascripts/countly/countly.common.js"), "utf8");

        /**
         * Cut a nested function declaration out of the frontend source
         * @param {string} name - function name
         * @returns {string} its source
         */
        function cut(name) {
            var marker = "function " + name + "(";
            var at = src.indexOf(marker);
            if (at === -1) {
                throw new Error("could not find " + marker + "; if it moved, update this test rather than deleting it");
            }
            var depth = 0;
            for (var i = src.indexOf("{", at); i < src.length; i++) {
                if (src[i] === "{") {
                    depth++;
                }
                else if (src[i] === "}") {
                    depth--;
                    if (depth === 0) {
                        return src.slice(at, i + 1);
                    }
                }
            }
            throw new Error("unbalanced braces after " + marker);
        }

        var body = cut("calculatePeriodObject") + "\n" + cut("getUniqArray") + "\n" + cut("getUniqCheckArray") + "\n" + cut("clone") + "\nreturn calculatePeriodObject;";

        /**
         * Run the frontend calculatePeriodObject for a period, as the dashboard does in the app's timezone
         * @param {string} period - period
         * @param {string} tz - timezone, set as moment's default the way the dashboard does
         * @returns {object} period object
         */
        function calc(period, tz) {
            moment.tz.setDefault(tz);
            /*eslint-disable no-new-func*/
            // the browser has underscore as _
            var fn = new Function("moment", "_", "_period", body)(moment, _, period);
            /*eslint-enable no-new-func*/
            return fn(period, moment.now());
        }

        cases.forEach(function(c) {
            TIMES.forEach(function(time) {
                it(c.period + " on " + c.day + " " + time + " " + c.tz, function() {
                    setClock(c.tz, c.day, time);
                    check(calc(c.period, c.tz), c);
                });
            });
        });
    });
});
