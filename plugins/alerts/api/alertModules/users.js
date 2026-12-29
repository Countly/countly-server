/**
 * @typedef {import('../parts/common-lib.js').Alert} Alert
 * @typedef {import('../parts/common-lib.js').App} App
 */

const log = require('../../../../api/utils/log.js')('alert:users');
const moment = require('moment-timezone');
const common = require('../../../../api/utils/common.js');
const commonLib = require("../parts/common-lib.js");

const METRIC_TO_PROPERTY_MAP = {
    "# of users": "u",
    "# of new users": "n",
};

module.exports.check = async({ alert, app, done, scheduledTo: date }) => {
    let { alertDataSubType, period, compareType, compareValue } = alert;
    const metricProperty = METRIC_TO_PROPERTY_MAP[alertDataSubType];
    compareValue = Number(compareValue);

    if (!metricProperty) {
        log.e(`Metric "${alert.alertDataSubType}" couldn't be mapped for alert ${alert._id.toString()}`);
        return done();
    }

    const metricValue = await getUserMetricByDate(app, metricProperty, date, period) || 0;
    log.d(alert._id, "value on", date, "is", metricValue);

    if (compareType === commonLib.COMPARE_TYPE_ENUM.MORE_THAN) {
        if (metricValue > compareValue) {
            log.d(alert._id, "triggered because", metricValue, "is more than", compareValue);
            await commonLib.trigger({ alert, app, metricValue, date }, log);
        }
    }
    else {
        const before = moment(date).subtract(1, commonLib.PERIOD_TO_DATE_COMPONENT_MAP[period]).toDate();
        const metricValueBefore = await getUserMetricByDate(app, metricProperty, before, period);
        log.d(alert._id, "value on", before, "is", metricValueBefore);
        if (!metricValueBefore) {
            return done();
        }

        const change = (metricValue / metricValueBefore - 1) * 100;
        const shouldTrigger = compareType === commonLib.COMPARE_TYPE_ENUM.INCREASED_BY
            ? change >= compareValue
            : change <= -compareValue;

        if (shouldTrigger) {
            log.d(alert._id, "triggered because", compareType, String(change) + "%");
            await commonLib.trigger({ alert, app, date, metricValue, metricValueBefore }, log);
        }
    }

    done();
};

module.exports.getUserMetricByDate = getUserMetricByDate;
/**
 * Returns user metric by date and metric type.
 * @param   {App}                       app    - app document
 * @param   {string}                    metric - e, n, t, u, d, m, mt, p
 * @param   {Date}                      date   - date of the value you're looking for
 * @param   {string}                    period - hourly|daily|monthly
 * @returns {Promise<number|undefined>}        - a promise resolves to metric value or undefined
 */
async function getUserMetricByDate(app, metric, date, period) {
    const dateComponents = commonLib.getDateComponents(date, app.timezone);
    // A person active on several days is in the `u` of each of those days, so daily
    // values can't be added up to a month. The year document (m: "2026:0") keeps
    // the unique count of every month in d.<month>.u
    const isMonthlyUnique = period === "monthly" && metric === "u";
    const monthFilter = String(dateComponents.years) + ":"
        + String(isMonthlyUnique ? 0 : dateComponents.months);
    // Scoped to the app. `users` holds one document per app per month (split by
    // a device-id postfix, hence the several records merged below), so a filter
    // on the month alone summed every app in the deployment into this app's metric.
    const records = await common.db.collection("users").find({ m: monthFilter, a: app._id.toString() }).toArray();

    // merge splitted records
    let number;
    for (let record of records) {
        let value;
        if (period === "hourly") {
            value = record?.d?.[dateComponents.days]?.[dateComponents.hours]?.[metric];
        }
        else if (period === "daily") {
            value = record?.d?.[dateComponents.days]?.[metric];
        }
        else if (isMonthlyUnique) {
            value = record?.d?.[dateComponents.months]?.[metric];
        }
        else if (period === "monthly") {
            for (let i = 1; i <= 31; i++) {
                const dailyValue = record?.d?.[i]?.[metric];
                if (typeof dailyValue === "number") {
                    if (typeof value !== "number") {
                        value = 0;
                    }
                    value += dailyValue;
                }
            }
        }

        if (typeof value === "number") {
            if (typeof number !== "number") {
                number = 0;
            }
            number += value;
        }
        value = undefined;
    }

    return number;
}
