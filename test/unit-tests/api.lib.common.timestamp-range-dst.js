require("should");
var moment = require("moment-timezone");
var countlyCommon = require("../../api/lib/countly.common.js");

// getTimestampRangeQuery turns the first and last day of the period into a ts range in the
// app's timezone. It used to read the zone's offset at UTC midnight of each date and apply it
// to local midnight. In zones whose DST switch happens in the hours between local midnight and
// UTC midnight (Australia, New Zealand) the offset at those two instants differs, so a boundary
// on a switch day moved by an hour: data from the previous evening leaked in, or the first hour
// of the day was dropped.
describe("countlyCommon.getTimestampRangeQuery on DST switch days", function() {
    // getPeriodObj keeps the period and timezone in module state; put back the defaults
    // so later suites in the same process do not inherit an Australian app
    after(function() {
        countlyCommon.setTimezone("UTC");
        countlyCommon.setPeriod("hour");
    });

    /**
     * Build the range for a period of whole days, the way the endpoints call it
     * @param {string} timezone - app timezone
     * @param {string} from - first day, YYYY-MM-DD
     * @param {string} to - last day, YYYY-MM-DD
     * @param {boolean} inSeconds - passed through
     * @returns {object} {$gte, $lt}
     */
    function rangeFor(timezone, from, to, inSeconds) {
        // the period array is read in the runner's local time, so local midnights keep
        // the selected dates the same whatever TZ the suite runs under
        var params = {
            qstring: {period: [moment(from).valueOf(), moment(to).valueOf()]},
            appTimezone: timezone
        };
        var periodObj = countlyCommon.getPeriodObj(params);
        periodObj.currentPeriodArr[0].should.equal(moment(from).format("YYYY.M.D"));
        periodObj.currentPeriodArr[periodObj.currentPeriodArr.length - 1].should.equal(moment(to).format("YYYY.M.D"));
        return countlyCommon.getTimestampRangeQuery(params, inSeconds);
    }

    /**
     * Midnight that starts a day in a timezone
     * @param {string} day - YYYY-MM-DD
     * @param {string} timezone - timezone
     * @returns {number} milliseconds
     */
    function startOfDay(day, timezone) {
        return moment.tz(day, timezone).valueOf();
    }

    it("starts at local midnight on the day DST begins (Australia/Sydney)", function() {
        var range = rangeFor("Australia/Sydney", "2026-10-04", "2026-10-10", false);
        range.$gte.should.equal(startOfDay("2026-10-04", "Australia/Sydney"));
        range.$lt.should.equal(startOfDay("2026-10-11", "Australia/Sydney"));
    });

    it("starts at local midnight on the day DST ends (Australia/Sydney)", function() {
        var range = rangeFor("Australia/Sydney", "2026-04-05", "2026-04-10", false);
        range.$gte.should.equal(startOfDay("2026-04-05", "Australia/Sydney"));
        range.$lt.should.equal(startOfDay("2026-04-11", "Australia/Sydney"));
    });

    it("ends at local midnight when the next day has a DST switch (Australia/Sydney)", function() {
        var range = rangeFor("Australia/Sydney", "2026-09-28", "2026-10-03", false);
        range.$gte.should.equal(startOfDay("2026-09-28", "Australia/Sydney"));
        range.$lt.should.equal(startOfDay("2026-10-04", "Australia/Sydney"));

        range = rangeFor("Australia/Sydney", "2026-03-28", "2026-04-04", false);
        range.$lt.should.equal(startOfDay("2026-04-05", "Australia/Sydney"));
    });

    it("returns seconds on a DST switch day when asked (Pacific/Auckland)", function() {
        var range = rangeFor("Pacific/Auckland", "2026-09-27", "2026-09-30", true);
        range.$gte.should.equal(startOfDay("2026-09-27", "Pacific/Auckland") / 1000);
        range.$lt.should.equal(startOfDay("2026-10-01", "Pacific/Auckland") / 1000);
    });

    it("keeps ordinary days and zones without the problem unchanged", function() {
        [
            ["America/New_York", "2026-03-08", "2026-03-10"],
            ["Europe/Berlin", "2026-03-29", "2026-03-31"],
            ["Asia/Kolkata", "2026-03-01", "2026-03-05"],
            ["UTC", "2026-03-01", "2026-03-05"],
            ["Australia/Sydney", "2026-06-01", "2026-06-07"]
        ].forEach(function(c) {
            var range = rangeFor(c[0], c[1], c[2], true);
            range.$gte.should.equal(startOfDay(c[1], c[0]) / 1000, c[0] + " start");
            range.$lt.should.equal(moment.tz(c[2], c[0]).add(1, "day").valueOf() / 1000, c[0] + " end");
        });
    });
});
