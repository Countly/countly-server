/**
 * Module for some common utility functions and references
 * @module api/utils/common
 */
/**
 * @typedef {import('../../types/requestProcessor').Params} Params
 * @typedef {import('../../types/common').TimeObject} TimeObject
 * @typedef {import('mongodb').ObjectId} ObjectId
 * @typedef {import('moment-timezone').Moment} MomentTimezone
 */

/** @lends module:api/utils/common **/
/** @type {import('../../types/common').Common} */
const common = {};

/** @type {import('moment-timezone')} */
const moment = require('moment-timezone');
const crypto = require('crypto');
const logger = require('./log.js');
const mcc_mnc_list = require('mcc-mnc-list');
const plugins = require('../../plugins/pluginManager.js');
const countlyConfig = require('./../config', 'dont-enclose');
const argon2 = require('argon2');
const mongodb = require('mongodb');
const semver = require('semver');
const _ = require('lodash');
const path = require('path');

var matchHtmlRegExp = /"|'|&(?!amp;|quot;|#39;|lt;|gt;|#46;|#36;)|<|>/;
var matchLessHtmlRegExp = /[<>]/;

common.plugins = plugins;

common.escape_html = function(string, more) {
    var str = '' + string;
    var match;
    if (more) {
        match = matchHtmlRegExp.exec(str);
    }
    else {
        match = matchLessHtmlRegExp.exec(str);
    }
    if (!match) {
        return str;
    }

    var escape;
    var html = '';
    var index = 0;
    var lastIndex = 0;

    for (index = match.index; index < str.length; index++) {
        switch (str.charCodeAt(index)) {
        case 34: // "
            escape = '&quot;';
            break;
        case 38: // &
            escape = '&amp;';
            break;
        case 39: // '
            escape = '&#39;';
            break;
        case 60: // <
            escape = '&lt;';
            break;
        case 62: // >
            escape = '&gt;';
            break;
        default:
            continue;
        }

        if (lastIndex !== index) {
            html += str.substring(lastIndex, index);
        }

        lastIndex = index + 1;
        html += escape;
    }

    return lastIndex !== index ? html + str.substring(lastIndex, index) : html;
};

common.encodeCharacters = function(str) {
    try {
        str = str + "";
        str = str.replace(/\u0000/g, "&#9647");
        str.replace(/[^\x00-\x7F]/g, function(c) {
            return encodeURI(c);
        });
        return str;
    }
    catch {
        return str;
    }
};

common.decode_html = function(string) {
    string = string.replace(/&#39;/g, "'");
    string = string.replace(/&quot;/g, '"');
    string = string.replace(/&lt;/g, '<');
    string = string.replace(/&gt;/g, '>');
    string = string.replace(/&amp;/g, '&');
    return string;
};

/**
 * Check if string is a valid json
 * @param {string} val - string that might be json encoded
 * @returns {object} with property data for parsed data and property valid to check if it was valid json encoded string or not
 **/
function getJSON(val) {
    var ret = {valid: false};
    try {
        ret.data = JSON.parse(val);
        if (ret.data && typeof ret.data === "object") {
            ret.valid = true;
        }
    }
    catch {
        //silent error
    }
    return ret;
}

/**
 * Whether a value is a plain object or an array, and so should be walked rather than escaped
 * as a scalar.
 *
 * Tested by prototype identity rather than by reading value.constructor. `constructor` is an
 * ordinary property name, so a JSON body can carry its own: {"constructor": true, ...} makes
 * value.constructor evaluate to true, which used to fail the check and return the object with
 * its keys and values unescaped. Since escape_html_entities is the replacer for every
 * returnOutput and returnMessage, that turned any user controlled property name into markup
 * wherever a response is rendered.
 *
 * Prototype identity cannot be spoofed by an own property, and it keeps the original intent:
 * ObjectIDs, Dates and other class instances are still escaped as scalars rather than walked.
 *
 * @param {Any} value - value under inspection
 * @returns {boolean} true when it should be recursed into
 */
function isPlainContainer(value) {
    if (Array.isArray(value)) {
        return true;
    }
    //stringifyEscaped calls this with whatever a holder happens to contain, unguarded,
    //and Object.getPrototypeOf(null) throws. The escape_html_entities call site checks
    //the type first, so this only has to be at least as permissive as that.
    if (typeof value !== 'object' || value === null) {
        return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

/**
* Check if value is a plain object, excluding arrays
*
* The object branch of stringifyEscaped copies into a fresh {}, so an array must
* not reach it - and does not need to, since an array's keys are indices and can
* be neither unsafe nor __proto__.
* @param  {any} value - value to check
* @returns {boolean} true if plain object and not an array
**/
function isPlainObject(value) {
    return !Array.isArray(value) && isPlainContainer(value);
}

/**
* Escape special characters in the given value, may be nested object
* @param  {string} key - key of the value
* @param  {any} value - value to escape
* @param  {boolean} more - if false, escapes only tags, if true escapes also quotes and ampersands
* @returns {any} escaped value
**/
function escape_html_entities(key, value, more) {
    if (typeof value === 'object' && value && isPlainContainer(value)) {
        if (Array.isArray(value)) {
            let replacement = [];
            for (let k = 0; k < value.length; k++) {
                if (typeof value[k] === "string") {
                    let ob = getJSON(value[k]);
                    if (ob.valid) {
                        replacement[common.escape_html(k, more)] = JSON.stringify(escape_html_entities(k, ob.data, more));
                    }
                    else {
                        replacement[k] = common.escape_html(value[k], more);
                    }
                }
                else {
                    replacement[k] = escape_html_entities(k, value[k], more);
                }
            }
            return replacement;
        }
        else {
            let replacement = {};
            for (let k in value) {
                if (Object.hasOwnProperty.call(value, k)) {
                    if (typeof value[k] === "string") {
                        let ob = getJSON(value[k]);
                        if (ob.valid) {
                            replacement[common.escape_html(k, more)] = JSON.stringify(escape_html_entities(k, ob.data, more));
                        }
                        else {
                            replacement[common.escape_html(k, more)] = common.escape_html(value[k], more);
                        }
                    }
                    else {
                        replacement[common.escape_html(k, more)] = escape_html_entities(k, value[k], more);
                    }
                }
            }
            return replacement;
        }
    }
    return value;
}

var unsafeHtmlChars = /["'&<>]/;

/**
* Cheap pre-check for whether a string could possibly parse into a JSON
* object/array. Only `{` or `[` (after optional whitespace) can, and getJSON
* only reports valid for objects/arrays, so everything else can skip the
* JSON.parse + exception entirely.
* @param  {string} str - string to check
* @returns {boolean} true if the string may be JSON encoded object/array
**/
function couldBeJSON(str) {
    for (var i = 0; i < str.length; i++) {
        var c = str.charCodeAt(i);
        if (c === 32 || c === 9 || c === 10 || c === 13) {
            continue;
        }
        return c === 123 || c === 91;
    }
    return false;
}

/**
* Escape a single string value the same way escape_html_entities does for
* strings it finds inside objects/arrays (including JSON encoded strings)
* @param  {string} str - value to escape
* @param  {boolean} more - if false, escapes only tags, if true escapes also quotes and ampersands
* @returns {string} escaped value
**/
function escapeStringValue(str, more) {
    if (couldBeJSON(str)) {
        var ob = getJSON(str);
        if (ob.valid) {
            return JSON.stringify(escape_html_entities("", ob.data, more));
        }
    }
    return common.escape_html(str, more);
}

/**
* JSON.stringify with html entities escaped in keys and string values.
*
* Equivalent output to the previous JSON.stringify(output, escape_html_entities)
* but orders of magnitude cheaper: escape_html_entities used as a replacer
* returned a fully escaped deep copy of every subtree, which JSON.stringify then
* walked while calling the replacer again on each child - re-copying and
* re-escaping the whole subtree at every level, so the work was O(nodes * depth)
* instead of O(nodes). Here every node is visited exactly once, no deep copies
* are made, and only keys/strings that actually contain unsafe characters are
* rewritten.
*
* @param  {any} output - value to serialize
* @param  {boolean} more - if false, escapes only tags, if true escapes also quotes and ampersands
* @returns {string} JSON string with escaped keys and values
**/
function stringifyEscaped(output, more) {
    var root = true;
    return JSON.stringify(output, function(key, value) {
        var isRoot = root;
        root = false;
        if (typeof value === 'string') {
            //strings are only escaped when their holder is a plain object/array,
            //never the top level value itself
            if (isRoot || !isPlainContainer(this)) {
                return value;
            }
            //nothing to escape and it cannot be JSON encoded data
            if (!unsafeHtmlChars.test(value) && !couldBeJSON(value)) {
                return value;
            }
            //a string different from the raw value came out of a toJSON() hook.
            //For non plain values (Date, ObjectId, ...) the old implementation
            //never saw the serialized form, so leave those alone. A toJSON hook
            //on a plain object is escaped: it would otherwise be a way to put
            //raw markup into a response that promises escaped output.
            if (this[key] !== value && !isPlainContainer(this[key])) {
                return value;
            }
            return escapeStringValue(value, more);
        }
        //by prototype, for the same reason as isPlainContainer: constructor is an
        //ordinary own key that JSON.parse and BSON will both set from input, so a
        //document carrying one skipped this branch entirely - its unsafe keys came
        //out raw and its own __proto__ key survived into the response
        if (isPlainObject(value)) {
            //copy only when a key needs escaping or has to be dropped, and then
            //only shallowly. An own __proto__ key (JSON.parse and BSON can both
            //produce one) is dropped: the previous implementation copied keys by
            //assignment onto a fresh object, so the inherited __proto__ setter
            //swallowed it and it never reached the response.
            var keys = Object.keys(value), i, needsCopy = false;
            for (i = 0; i < keys.length; i++) {
                if (unsafeHtmlChars.test(keys[i]) || keys[i] === '__proto__') {
                    needsCopy = true;
                    break;
                }
            }
            if (!needsCopy) {
                return value;
            }
            var escaped = {};
            for (i = 0; i < keys.length; i++) {
                if (keys[i] === '__proto__') {
                    continue;
                }
                escaped[common.escape_html(keys[i], more)] = value[keys[i]];
            }
            return escaped;
        }
        return value;
    });
}
common.stringifyEscaped = stringifyEscaped;

common.getJSON = getJSON;

common.log = logger;
const log = logger('api:utils:common');

common.dbMap = {
    'events': 'e',
    'total': 't',
    'new': 'n',
    'unique': 'u',
    'duration': 'd',
    'durations': 'ds',
    'frequency': 'f',
    'loyalty': 'l',
    'sum': 's',
    'dur': 'dur',
    'count': 'c'
};

common.dbUserMap = {
    'device_id': 'did',
    'user_id': 'uid',
    'first_seen': 'fs',
    'last_seen': 'ls',
    'last_payment': 'lp',
    'session_duration': 'sd',
    'total_session_duration': 'tsd',
    'session_count': 'sc',
    'device': 'd',
    'device_type': 'dt',
    'manufacturer': 'mnf',
    'carrier': 'c',
    'city': 'cty',
    'region': 'rgn',
    'country_code': 'cc',
    'platform': 'p',
    'platform_version': 'pv',
    'app_version': 'av',
    'app_version_major': 'av_major',
    'app_version_minor': 'av_minor',
    'app_version_patch': 'av_patch',
    'last_begin_session_timestamp': 'lbst',
    'last_end_session_timestamp': 'lest',
    'has_ongoing_session': 'hos',
    'previous_events': 'pe',
    'resolution': 'r',
    'has_hinge': 'hh',
};

common.dbUniqueMap = {
    "*": [common.dbMap.unique],
    users: [common.dbMap.unique, common.dbMap.durations, common.dbMap.frequency, common.dbMap.loyalty]
};

common.dbEventMap = {
    'user_properties': 'up',
    'timestamp': 'ts',
    'segmentations': 'sg',
    'count': 'c',
    'sum': 's',
    'duration': 'dur',
    'previous_events': 'pe'
};

common.config = countlyConfig;

common.moment = moment;

common.crypto = crypto;

common.os_mapping = {
    "webos": "webos",
    "brew": "brew",
    "unknown": "unk",
    "undefined": "unk",
    "tvos": "atv",
    "apple tv": "atv",
    "watchos": "wos",
    "unity editor": "uty",
    "qnx": "qnx",
    "os/2": "os2",
    "amazon fire tv": "aft",
    "amazon": "amz",
    "web": "web",
    "windows": "mw",
    "open bsd": "ob",
    "searchbot": "sb",
    "sun os": "so",
    "solaris": "so",
    "beos": "bo",
    "mac osx": "o",
    "macos": "o",
    "mac": "o",
    "osx": "o",
    "linux": "l",
    "unix": "u",
    "ios": "i",
    "android": "a",
    "blackberry": "b",
    "windows phone": "w",
    "wp": "w",
    "roku": "r",
    "symbian": "s",
    "chrome": "c",
    "debian": "d",
    "nokia": "n",
    "firefox": "f",
    "tizen": "t",
    "arch": "l"
};

common.base64 = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o", "p", "q", "r", "s", "t", "u", "v", "w", "x", "y", "z", "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z", "+", "/"];

common.dbPromise = function() {
    var args = Array.prototype.slice.call(arguments);
    return new Promise(function(resolve, reject) {
        var collection = common.db.collection(args[0]),
            method = args[1];

        if (method === 'find') {
            collection[method].apply(collection, args.slice(2)).toArray(function(err, result) {
                if (err) {
                    reject(err);
                }
                else {
                    resolve(result);
                }
            });
        }
        else {
            collection[method].apply(collection, args.slice(2).concat([function(err, result) {
                if (err) {
                    reject(err);
                }
                else {
                    resolve(result);
                }
            }]));
        }

    });
};

common.getDescendantProp = function(obj, desc) {
    desc = String(desc);

    if (desc.indexOf(".") === -1) {
        return obj[desc];
    }

    var arr = desc.split(".");
    while (arr.length && (obj = obj[arr.shift()])) {
        //doing operator in the loop condition
    }

    return obj;
};


common.isNumber = function(n) {
    return !isNaN(parseFloat(n)) && isFinite(n);
};

common.convertToType = function(value, preventParsingToNumber) {
    //handle array values
    if (Array.isArray(value)) {
        for (var i = 0; i < value.length; i++) {
            value[i] = common.convertToType(value[i], true);
        }
        return value;
    }
    else if (value && typeof value === "object") {
        for (var key in value) {
            value[key] = common.convertToType(value[key]);
        }
        return value;
    }
    //if value can be a number
    else if (common.isNumber(value)) {
        //check if it is string but is less than 16 length
        if (preventParsingToNumber) {
            return value;
        }
        else if (value.length && value.length <= 16) {
            //convert to number
            return parseFloat(value);
        }
        //check if it is number, but longer than 16 digits (max limit)
        else if ((Math.round(value) + "").length > 16) {
            //convert to string
            return value + "";
        }
        else {
            //return number as is
            return value;
        }
    }
    else {
        //return as string
        return value + "";
    }
};

common.safeDivision = function(dividend, divisor) {
    var tmpAvgVal;
    tmpAvgVal = dividend / divisor;
    if (!tmpAvgVal || tmpAvgVal === Number.POSITIVE_INFINITY) {
        tmpAvgVal = 0;
    }
    return tmpAvgVal;
};

common.zeroFill = function(number, width) {
    width -= number.toString().length;

    if (width > 0) {
        return new Array(width + (/\./.test(number) ? 2 : 1)).join('0') + number;
    }

    return number + ""; // always return a string
};

common.arrayAddUniq = function(arr, item) {
    if (!arr) {
        arr = [];
    }

    if (toString.call(item) === "[object Array]") {
        for (var i = 0; i < item.length; i++) {
            if (arr.indexOf(item[i]) === -1) {
                arr[arr.length] = item[i];
            }
        }
    }
    else {
        if (arr.indexOf(item) === -1) {
            arr[arr.length] = item;
        }
    }
};

common.sha1Hash = function(str, addSalt) {
    var salt = (addSalt) ? new Date().getTime() : '';
    return crypto.createHmac('sha1', salt + '').update(str + '').digest('hex');
};

/**
* Derive the internal app user id (_id of the app_users document) from an app
* and a device id. The id is derived from the app's immutable identity key
* (app.id_key) rather than its current app key, so the app key can be rotated
* without re-keying existing users. For apps that predate id_key the value is
* absent and we fall back to the current key, which equals the value the id was
* originally derived from, keeping existing ids byte-identical (no migration).
* @param {object} app - the app document (must have key and optionally id_key)
* @param {string} deviceId - the device id from the SDK request
* @returns {string} sha1 hex app user id
*/
common.getAppUserId = function(app, deviceId) {
    var idKey = (app && (app.id_key || app.key)) || "";
    return crypto.createHash('sha1').update(idKey + deviceId + "").digest('hex');
};

/**
* Record the last time data was received for the specific app key used on a
* request. Lets administrators see whether an old (rotated-away) key is still
* in use before retiring it. Throttled to at most one write per key per hour to
* keep it off the hot path; also updates the in-memory copy so a cached app
* document does not trigger repeated writes within the cache window.
* @param {object} app - the app document (with keys array)
* @param {string} usedKey - the app key value the request authenticated with
* @returns {void}
*/
common.recordAppKeyUsage = function(app, usedKey) {
    if (!app || !Array.isArray(app.keys) || !common.db) {
        return;
    }
    var k = usedKey + "";
    var nowSec = Math.floor(Date.now() / 1000);
    for (var i = 0; i < app.keys.length; i++) {
        if (app.keys[i].key === k) {
            if (!app.keys[i].last_data || app.keys[i].last_data < nowSec - 3600) {
                app.keys[i].last_data = nowSec;
                common.db.collection("apps").update({_id: app._id, "keys.key": k}, {$set: {"keys.$.last_data": nowSec}}, function() {});
            }
            return;
        }
    }
};

/**
* Resolve an app by an incoming SDK app key for the ingestion/fetch hot path.
* Looks up the accepted-keys array first, then falls back to the current-key
* field. This is deliberately two single-field index lookups rather than one
* {$or:[{key},{keys.key}]} query: MongoDB cannot reliably serve such an $or via
* index union, so on this hot path it degrades to a full collection scan of the
* apps collection. Each lookup here is an indexed equality, and the readBatcher
* caches both (including misses), so the DB sees at most one query per shape per
* cache period.
*
* The keys.key lookup matches every app once its accepted-keys array exists
* (createApp/updateApp populate it, plus a one-time startup backfill), and also
* matches a rotated-away old key during its grace period. The key fallback keeps
* apps that predate the array — or that have not been backfilled yet — fully
* resolvable, so correctness never depends on the backfill having run.
* @param {string} appKey - incoming SDK app key
* @param {Function} callback - callback(err, app) with the resolved app or null
* @returns {void}
*/
common.resolveAppByKey = function(appKey, callback) {
    var key = appKey + "";
    common.readBatcher.getOne("apps", {"keys.key": key}, function(err, app) {
        if (app) {
            return callback(err, app);
        }
        common.readBatcher.getOne("apps", {"key": key}, function(err2, app2) {
            if (app2) {
                return callback(err2, app2);
            }
            return callback(err2 || err, null);
        });
    });
};

/**
* Invalidate any cached apps entry that resolveAppByKey may have loaded for an
* incoming SDK key, covering both lookup shapes (keys.key and key).
* @param {string} appKey - incoming SDK app key
* @returns {void}
*/
common.invalidateAppByKey = function(appKey) {
    var key = appKey + "";
    common.readBatcher.invalidate("apps", {"keys.key": key}, {}, false);
    common.readBatcher.invalidate("apps", {"key": key}, {}, false);
};

common.sha512Hash = function(str, addSalt) {
    var salt = (addSalt) ? new Date().getTime() : '';
    return crypto.createHmac('sha512', salt + '').update(str + '').digest('hex');
};

common.argon2Hash = function(str) {
    return argon2.hash(str);
};

common.md5Hash = function(str) {
    return crypto.createHash('md5').update(str + '').digest('hex');
};

common.fillTimeObject = function(params, object, property, increment) {
    increment = (increment) ? increment : 1;
    var timeObj = params.time;

    if (!timeObj || !timeObj.yearly || !timeObj.monthly || !timeObj.weekly || !timeObj.daily || !timeObj.hourly) {
        return false;
    }

    object[timeObj.yearly + '.' + property] = increment;
    object[timeObj.monthly + '.' + property] = increment;
    object[timeObj.daily + '.' + property] = increment;

    // If the property parameter contains a dot, hourly data is not saved in
    // order to prevent two level data (such as 2012.7.20.TR.u) to get out of control.
    if (property.indexOf('.') === -1) {
        object[timeObj.hourly + '.' + property] = increment;
    }

    // For properties that hold the unique visitor count we store weekly data as well.
    if (property.substr(-2) === ("." + common.dbMap.unique) ||
            property === common.dbMap.unique ||
            property.substr(0, 2) === (common.dbMap.frequency + ".") ||
            property.substr(0, 2) === (common.dbMap.loyalty + ".") ||
            property.substr(0, 3) === (common.dbMap.durations + ".") ||
            property === common.dbMap.paying) {
        object[timeObj.yearly + ".w" + timeObj.weekly + '.' + property] = increment;
    }
};

common.initTimeObj = function(appTimezone, reqTimestamp) {
    var currTimestamp,
        curMsTimestamp,
        tmpMoment,
        currDateWithoutTimestamp = moment();

    // Check if the timestamp parameter exists in the request and is a 10 or 13 digit integer, handling also float timestamps with ms after dot
    if (reqTimestamp && (Math.round(parseFloat(reqTimestamp, 10)) + "").length === 10 && common.isNumber(reqTimestamp)) {
        // If the received timestamp is greater than current time use the current time as timestamp
        currTimestamp = (parseInt(reqTimestamp, 10) > currDateWithoutTimestamp.unix()) ? currDateWithoutTimestamp.unix() : parseInt(reqTimestamp, 10);
        curMsTimestamp = (parseInt(reqTimestamp, 10) > currDateWithoutTimestamp.unix()) ? currDateWithoutTimestamp.valueOf() : parseFloat(reqTimestamp, 10) * 1000;
        tmpMoment = moment(currTimestamp * 1000);
    }
    else if (reqTimestamp && (Math.round(parseFloat(reqTimestamp, 10)) + "").length === 13 && common.isNumber(reqTimestamp)) {
        var tmpTimestamp = Math.floor(parseInt(reqTimestamp, 10) / 1000);
        currTimestamp = (tmpTimestamp > currDateWithoutTimestamp.unix()) ? currDateWithoutTimestamp.unix() : tmpTimestamp;
        curMsTimestamp = (tmpTimestamp > currDateWithoutTimestamp.unix()) ? currDateWithoutTimestamp.valueOf() : parseInt(reqTimestamp, 10);
        tmpMoment = moment(currTimestamp * 1000);
    }
    else {
        tmpMoment = moment();
        currTimestamp = tmpMoment.unix(); // UTC
        curMsTimestamp = tmpMoment.valueOf();
    }

    if (appTimezone) {
        currDateWithoutTimestamp.tz(appTimezone);
        tmpMoment.tz(appTimezone);
    }

    return {
        now: tmpMoment,
        nowUTC: tmpMoment.clone().utc(),
        nowWithoutTimestamp: currDateWithoutTimestamp,
        timestamp: currTimestamp,
        mstimestamp: curMsTimestamp,
        yearly: tmpMoment.format("YYYY"),
        monthly: tmpMoment.format("YYYY.M"),
        daily: tmpMoment.format("YYYY.M.D"),
        hourly: tmpMoment.format("YYYY.M.D.H"),
        weekly: Math.ceil(tmpMoment.format("DDD") / 7),
        weeklyISO: tmpMoment.isoWeek(),
        month: tmpMoment.format("M"),
        day: tmpMoment.format("D"),
        hour: tmpMoment.format("H")
    };
};

common.getDate = function(timestamp, timezone) {
    var tmpDate = (timestamp) ? moment.unix(timestamp) : moment();

    if (timezone) {
        tmpDate.tz(timezone);
    }

    return tmpDate;
};

common.getDOY = function(timestamp, timezone) {
    var endDate;
    if (timestamp && timestamp.toString().length === 13) {
        endDate = (timestamp) ? moment.unix(timestamp / 1000) : moment();
    }
    else {
        endDate = (timestamp) ? moment.unix(timestamp) : moment();
    }

    if (timezone) {
        endDate.tz(timezone);
    }

    return endDate.dayOfYear();
};

common.getDaysInYear = function(year) {
    if (new Date(year, 1, 29).getMonth() === 1) {
        return 366;
    }
    else {
        return 365;
    }
};

common.getISOWeeksInYear = function(year) {
    var d = new Date(year, 0, 1),
        isLeap = new Date(year, 1, 29).getMonth() === 1;

    //Check for a Jan 1 that's a Thursday or a leap year that has a
    //Wednesday Jan 1. Otherwise it's 52
    return d.getDay() === 4 || isLeap && d.getDay() === 3 ? 53 : 52;
};


/**
 * Parse a declared Object or Array argument that arrived as its JSON text.
 *
 * Request parameters are scalars by the time a handler sees them, so a caller
 * that means to send a structure sends its JSON. This lets a declared type
 * accept either form, so an endpoint does not have to parse it itself.
 *
 * Applied wherever a structure is declared, not only at the literal "Object" and
 * "Array" types: a nested schema declares one too.
 *
 * Widening only: an argument that was already the declared type is untouched,
 * and text that is not that type still fails the check below.
 * @param {any} value - the argument as supplied
 * @param {string} type - the declared type, "Object" or "Array"
 * @returns {any} the parsed value, or the original when it does not apply
 */
function parseDeclaredStructure(value, type) {
    if (typeof value !== "string" || !value.length) {
        return value;
    }
    var parsed;
    try {
        parsed = JSON.parse(value);
    }
    catch {
        return value;
    }
    if (type === "Array" && Array.isArray(parsed)) {
        return parsed;
    }
    if (type === "Object" && parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed;
    }
    return value;
}

common.validateArgs = function(args, argProperties, returnErrors) {
    if (arguments.length === 2) {
        returnErrors = false;
    }

    var returnObj;

    if (returnErrors) {
        returnObj = {
            result: true,
            errors: [],
            obj: {}
        };
    }
    else {
        returnObj = {};
    }

    if (!args) {
        if (returnErrors) {
            returnObj.result = false;
            returnObj.errors.push("Missing 'args' parameter");
            delete returnObj.obj;
            return returnObj;
        }
        else {
            return false;
        }
    }

    for (var arg in argProperties) {
        let argState = true,
            parsed;
        if (argProperties[arg].required) {
            if (args[arg] === void 0) {
                if (returnErrors) {
                    returnObj.errors.push("Missing " + arg + " argument");
                    returnObj.result = false;
                    argState = false;
                }
                else {
                    return false;
                }
            }
        }
        if (args[arg] !== void 0) {
            if (argProperties[arg].type) {
                if (argProperties[arg].type === 'Number') {
                    if (toString.call(args[arg]) !== '[object ' + argProperties[arg].type + ']') {
                        if (returnErrors) {
                            returnObj.errors.push("Invalid type for " + arg);
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }
                }
                else if (argProperties[arg].type === 'String') {
                    if (argState && argProperties[arg].trim && args[arg]) {
                        args[arg] = args[arg].trim();
                    }
                    if (toString.call(args[arg]) !== '[object ' + argProperties[arg].type + ']') {
                        if (returnErrors) {
                            returnObj.errors.push("Invalid type for " + arg);
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }
                }
                else if (argProperties[arg].type === 'IntegerString') {
                    if (args[arg] === null && !argProperties[arg].required) {
                        // do nothing
                    }
                    else if (typeof args[arg] === 'string' && !isNaN(parseInt(args[arg]))) {
                        parsed = parseInt(args[arg]);
                    }
                    else if (typeof args[arg] === 'number') {
                        parsed = args[arg];
                    }
                    else {
                        if (returnErrors) {
                            returnObj.errors.push("Invalid type for " + arg);
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }
                }
                else if (argProperties[arg].type === 'URL') {
                    if (toString.call(args[arg]) !== '[object String]') {
                        if (returnErrors) {
                            returnObj.errors.push("Invalid type for " + arg);
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }
                    else {
                        if (argState && argProperties[arg].trim && args[arg]) {
                            args[arg] = args[arg].trim();
                        }
                        let { URL } = require('url');
                        try {
                            new URL(args[arg]);
                        }
                        catch {
                            if (returnErrors) {
                                returnObj.errors.push('Invalid url string ' + arg);
                                returnObj.result = false;
                                argState = false;
                            }
                            else {
                                return false;
                            }
                        }
                    }
                }
                else if (argProperties[arg].type === 'URLString') {
                    if (toString.call(args[arg]) !== '[object String]') {
                        if (returnErrors) {
                            returnObj.errors.push("Invalid type for " + arg);
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }
                    else {
                        let { URL } = require('url');
                        try {
                            parsed = new URL(args[arg]);
                        }
                        catch {
                            if (returnErrors) {
                                returnObj.errors.push('Invalid URL string ' + arg);
                                returnObj.result = false;
                                argState = false;
                            }
                            else {
                                return false;
                            }
                        }
                    }
                }
                else if (argProperties[arg].type === 'Email') {
                    if (toString.call(args[arg]) !== '[object String]') {
                        if (returnErrors) {
                            returnObj.errors.push("Invalid type for " + arg);
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }
                    else if (args[arg] && !/[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?/i.test(args[arg])) {
                        if (returnErrors) {
                            returnObj.errors.push("Invalid url string " + arg);
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }
                }
                else if (argProperties[arg].type === 'Boolean') {
                    if (!(args[arg] !== true || args[arg] !== false || toString.call(args[arg]) !== '[object Boolean]')) {
                        if (returnErrors) {
                            returnObj.errors.push("Invalid type for " + arg);
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }
                }
                else if (argProperties[arg].type === 'BooleanString') {
                    if (args[arg] === null && !argProperties[arg].required) {
                        // do nothing
                    }
                    else if (typeof args[arg] === 'string' && (args[arg] === 'true' || args[arg] === 'false')) {
                        parsed = args[arg] === 'true';
                    }
                    else if (typeof args[arg] === 'boolean') {
                        parsed = args[arg];
                    }
                    else {
                        if (returnErrors) {
                            returnObj.errors.push("Invalid type for " + arg);
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }
                }
                else if (argProperties[arg].type === 'Date') {
                    if (args[arg] === null && !argProperties[arg].required) {
                        // do nothing
                    }
                    else if (typeof args[arg] === 'string' && !isNaN(new Date(args[arg]))) {
                        parsed = new Date(args[arg]);
                    }
                    else if (typeof args[arg] === 'number' && args[arg] > 1000000000000 && args[arg] < 2000000000000) { // it's bad and I know it!
                        parsed = new Date(args[arg]);
                    }
                    else if (typeof args[arg] === 'number' && args[arg] > 1000000000 && args[arg] < 2000000000) { // it's bad and I know it!
                        parsed = new Date(args[arg] * 1000);
                    }
                    else if (args[arg] instanceof Date && !isNaN(new Date(args[arg]))) {
                        parsed = args[arg];
                    }
                    else {
                        if (returnErrors) {
                            returnObj.errors.push("Invalid type for " + arg);
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }
                }
                else if (argProperties[arg].type === 'Array') {
                    args[arg] = parseDeclaredStructure(args[arg], 'Array');
                    if (!Array.isArray(args[arg])) {
                        if (returnErrors) {
                            returnObj.errors.push("Invalid type for " + arg);
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }
                    else {
                        parsed = args[arg];
                    }
                }
                else if (argProperties[arg].type === 'String[]') {
                    if (typeof args[arg] === 'string') {
                        try {
                            args[arg] = JSON.parse(args[arg]);
                        }
                        catch {
                            return false;
                        }
                    }
                    if (Array.isArray(args[arg])) {
                        let allStrings = true;
                        for (const item of args[arg]) {
                            if (typeof item !== 'string') {
                                allStrings = false;
                                break;
                            }
                        }

                        if (!allStrings) {
                            if (returnErrors) {
                                returnObj.errors.push("Invalid type for " + arg + ": all elements must be strings");
                                returnObj.result = false;
                                argState = false;
                            }
                            else {
                                return false;
                            }
                        }
                    }
                }
                else if (argProperties[arg].type === 'Object') {
                    args[arg] = parseDeclaredStructure(args[arg], 'Object');
                    if (toString.call(args[arg]) !== '[object ' + argProperties[arg].type + ']' && !(!argProperties[arg].required && args[arg] === null)) {
                        if (returnErrors) {
                            returnObj.errors.push("Invalid type for " + arg);
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }
                    else {
                        parsed = args[arg];
                    }
                }
                else if (argProperties[arg].type === 'ObjectID') {
                    if (!argProperties[arg].required && args[arg] === null) {
                        // do nothing
                    }
                    else if (typeof args[arg] === 'string') {
                        if (mongodb.ObjectId.isValid(args[arg])) {
                            parsed = new mongodb.ObjectId(args[arg]);
                        }
                        else {
                            if (returnErrors) {
                                returnObj.errors.push('Incorrect ObjectID for ' + arg);
                                returnObj.result = false;
                                argState = false;
                            }
                            else {
                                return false;
                            }
                        }
                    }
                    else if (args[arg] instanceof mongodb.ObjectId) {
                        parsed = args[arg];
                    }
                    else {
                        if (returnErrors) {
                            returnObj.errors.push('Neither ObjectID string or ObjectID instance for ' + arg);
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }
                }
                else if (argProperties[arg].type === 'RegExp') {
                    if (!argProperties[arg].required && args[arg] === null) {
                        // do nothing
                    }
                    else if (typeof args[arg] === 'string') {
                        try {
                            parsed = new RegExp(_.escapeRegExp(args[arg]), argProperties[arg].mods || undefined);
                        }
                        catch {
                            if (returnErrors) {
                                returnObj.errors.push('Incorrect regex: ' + args[arg]);
                                returnObj.result = false;
                                argState = false;
                            }
                            else {
                                return false;
                            }
                        }
                    }
                    else if (args[arg] instanceof RegExp) {
                        parsed = args[arg];
                    }
                    else {
                        if (returnErrors) {
                            returnObj.errors.push('Must be a valid regexp string or RegExp instance');
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }
                }
                else if (argProperties[arg].type === 'JSON') {
                    if (typeof args[arg] === 'object') {
                        parsed = JSON.stringify(args[arg]);
                    }
                    else if (typeof args[arg] === 'string') {
                        try {
                            parsed = JSON.stringify(JSON.parse(args[arg])); // to remove all whitespaces
                        }
                        catch {
                            if (returnErrors) {
                                returnObj.errors.push("Invalid JSON for " + arg);
                                returnObj.result = false;
                                argState = false;
                            }
                            else {
                                return false;
                            }
                        }
                    }
                    else {
                        if (returnErrors) {
                            returnObj.errors.push("Invalid JSON for " + arg);
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }
                }
                else if (Array.isArray(argProperties[arg].type) && argProperties[arg].multiple) { //ALLOW MULTIPLE TYPES FOR ARGUMENT
                    const argType = typeof args[arg];
                    const allowedTypes = argProperties[arg].type.map(t => t.toLowerCase());

                    if (!Array.isArray(args[arg]) && !allowedTypes.includes(argType)) {
                        if (returnErrors) {
                            returnObj.errors.push("Invalid type for " + arg);
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }
                    else if (Array.isArray(args[arg]) && !allowedTypes.includes('array')) {
                        if (returnErrors) {
                            returnObj.errors.push("Invalid type for " + arg);
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }
                }
                else if (typeof argProperties[arg].type === 'object' && !argProperties[arg].array) {
                    //a nested schema declares an object just as surely as type: "Object"
                    args[arg] = parseDeclaredStructure(args[arg], 'Object');
                    if (typeof args[arg] !== 'object' && !(!argProperties[arg].required && args[arg] === null)) {
                        if (returnErrors) {
                            returnObj.errors.push("Invalid type for " + arg);
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }

                    let schema = argProperties[arg].discriminator ? argProperties[arg].discriminator(args[arg]) : argProperties[arg].type;

                    let subret = common.validateArgs(args[arg], schema, returnErrors);
                    if (returnErrors && !subret.result) {
                        returnObj.errors.push(...subret.errors.map(e => `${arg}: ${e}`));
                        returnObj.result = false;
                        argState = false;
                    }
                    else if (!returnErrors && !subret) {
                        return false;
                    }
                    else {
                        parsed = args[arg];
                        // parsed = subret.obj;
                    }
                }
                else if ((typeof argProperties[arg].type === 'object' && argProperties[arg].array) || argProperties[arg].type.indexOf('[]') === argProperties[arg].type.length - 2) {
                    //and a nested schema marked array declares an array
                    args[arg] = parseDeclaredStructure(args[arg], 'Array');
                    if (!Array.isArray(args[arg])) {
                        if (returnErrors) {
                            returnObj.errors.push("Invalid type for " + arg);
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }
                    else if (args[arg].length) {
                        let type,
                            discriminator = argProperties[arg].discriminator,
                            scheme = {},
                            ret;

                        if (typeof argProperties[arg].type === 'object' && argProperties[arg].array) {
                            type = argProperties[arg].type;
                        }
                        else {
                            type = argProperties[arg].type.substr(0, argProperties[arg].type.length - 2);
                        }

                        args[arg].forEach((v, i) => {
                            scheme[i] = { type: discriminator ? discriminator(v) : type, nonempty: argProperties[arg].nonempty, required: true };
                        });

                        ret = common.validateArgs(args[arg], scheme, true);
                        if (!ret.result) {
                            if (returnErrors) {
                                returnObj.errors.push(...ret.errors.map(e => `${arg}: ${e}`));
                                returnObj.result = false;
                                argState = false;
                            }
                            else {
                                return false;
                            }
                        }
                        else {
                            parsed = Object.values(ret.obj);
                        }
                    }
                    else {
                        parsed = args[arg];
                    }
                }
                else {
                    if (returnErrors) {
                        returnObj.errors.push("Invalid type declaration for " + arg);
                        returnObj.result = false;
                        argState = false;
                    }
                    else {
                        return false;
                    }
                }
            }
            else {
                if (toString.call(args[arg]) !== '[object String]') {
                    if (returnErrors) {
                        returnObj.errors.push(arg + " should be string");
                        returnObj.result = false;
                        argState = false;
                    }
                    else {
                        return false;
                    }
                }
            }

            if (argProperties[arg]['max-length']) {
                if (args[arg] && args[arg].length > argProperties[arg]['max-length']) {
                    if (returnErrors) {
                        returnObj.errors.push("Length of " + arg + " is greater than max length value");
                        returnObj.result = false;
                        argState = false;
                    }
                    else {
                        return false;
                    }
                }
            }

            if (argProperties[arg]['min-length']) {
                if (args[arg] && args[arg].length < argProperties[arg]['min-length']) {
                    if (returnErrors) {
                        returnObj.errors.push("Length of " + arg + " is lower than min length value");
                        returnObj.result = false;
                        argState = false;
                    }
                    else {
                        return false;
                    }
                }
            }

            if (argProperties[arg].max) {
                if (args[arg] > argProperties[arg].max) {
                    if (returnErrors) {
                        returnObj.errors.push(arg + " is greater than max value");
                        returnObj.result = false;
                        argState = false;
                    }
                    else {
                        return false;
                    }
                }
            }

            if (argProperties[arg].min) {
                if (args[arg] < argProperties[arg].min) {
                    if (returnErrors) {
                        returnObj.errors.push(arg + " is lower than min value");
                        returnObj.result = false;
                        argState = false;
                    }
                    else {
                        return false;
                    }
                }
            }

            if (argProperties[arg]['has-number']) {
                if (!/\d/.test(args[arg])) {
                    if (returnErrors) {
                        returnObj.errors.push(arg + " should have number");
                        returnObj.result = false;
                        argState = false;
                    }
                    else {
                        return false;
                    }
                }
            }

            if (argProperties[arg]['has-char']) {
                if (!/[A-Za-z]/.test(args[arg])) {
                    if (returnErrors) {
                        returnObj.errors.push(arg + " should have char");
                        returnObj.result = false;
                        argState = false;
                    }
                    else {
                        return false;
                    }
                }
            }

            if (argProperties[arg]['has-upchar']) {
                if (!/[A-Z]/.test(args[arg])) {
                    if (returnErrors) {
                        returnObj.errors.push(arg + " should have upchar");
                        returnObj.result = false;
                        argState = false;
                    }
                    else {
                        return false;
                    }
                }
            }

            if (argProperties[arg]['has-special']) {
                if (!/[^A-Za-z\d]/.test(args[arg])) {
                    if (returnErrors) {
                        returnObj.errors.push(arg + " should have special character");
                        returnObj.result = false;
                        argState = false;
                    }
                    else {
                        return false;
                    }
                }
            }

            if (argProperties[arg].in) {
                let inn = typeof argProperties[arg].in === 'function' ? argProperties[arg].in() : argProperties[arg].in;

                if ((Array.isArray(args[arg]) && args[arg].filter(x => inn.indexOf(x) === -1).length) ||
                    (!Array.isArray(args[arg]) && inn.indexOf(args[arg]) === -1)) {
                    if (returnErrors) {
                        returnObj.errors.push("Value of " + arg + " is invalid");
                        returnObj.result = false;
                        argState = false;
                    }
                    else {
                        return false;
                    }
                }
            }

            if (argProperties[arg].nonempty) {
                if (parsed !== null && parsed !== undefined) {
                    let value = parsed;
                    if (argProperties[arg].type === 'JSON') {
                        value = JSON.parse(value);
                    }
                    let any = false;
                    // eslint-disable-next-line no-unused-vars
                    for (let ignored in value) {
                        any = true;
                        break;
                    }
                    if (!any) {
                        if (returnErrors) {
                            returnObj.errors.push(`Value of ${arg} must not be empty`);
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }
                }
            }

            if (argProperties[arg].custom) {
                let err = argProperties[arg].custom(args[arg]);
                if (err) {
                    if (returnErrors) {
                        returnObj.errors.push(err);
                        returnObj.result = false;
                        argState = false;
                    }
                    else {
                        return false;
                    }
                }
            }

            if (argProperties[arg].regex) {
                try {
                    var re = new RegExp(argProperties[arg].regex);
                    if (!re.test(args[arg])) {
                        if (returnErrors) {
                            returnObj.errors.push(arg + " is not correct format");
                            returnObj.result = false;
                            argState = false;
                        }
                        else {
                            return false;
                        }
                    }
                }
                catch {
                    if (returnErrors) {
                        returnObj.errors.push('Incorrect regex: ' + args[arg]);
                        returnObj.result = false;
                        argState = false;
                    }
                    else {
                        return false;
                    }
                }
            }

            if (argState && returnErrors && !argProperties[arg]['exclude-from-ret-obj']) {
                returnObj.obj[arg] = parsed === undefined ? args[arg] : parsed;
            }
            else if (!returnErrors && !argProperties[arg]['exclude-from-ret-obj']) {
                returnObj[arg] = parsed === undefined ? args[arg] : parsed;
            }
        }
    }

    if (returnErrors && !returnObj.result) {
        delete returnObj.obj;
        return returnObj;
    }
    else {
        return returnObj;
    }
};

common.fixEventKey = function(eventKey) {
    var shortEventName = eventKey.replace(/system\.|\.\.|\$/g, "");

    if (shortEventName.length >= 128) {
        return false;
    }
    //the key is stored as a field name (d.<day>.<key>.<metric> on the totals
    //document, and as part of the per-event collection hash), so a key naming an
    //Object.prototype member is prefixed the same way a forbidden segmentation
    //value is. Every caller derives its collection name and its stored paths from
    //this return value, so prefixing here keeps write and read agreeing.
    if (common.isForbiddenFieldName(shortEventName)) {
        return "[CLY]" + shortEventName;
    }
    return shortEventName;
};

common.blockResponses = function(params) {
    params.blockResponses = true;
};

common.unblockResponses = function(params) {
    params.blockResponses = false;
};

common.returnRaw = function(params, returnCode, body, heads) {
    params.response = {
        code: returnCode,
        body: body
    };

    if (params && params.APICallback && typeof params.APICallback === 'function') {
        if (!params.blockResponses && (!params.res || !params.res.finished)) {
            if (!params.res) {
                params.res = {};
            }
            params.res.finished = true;
            params.APICallback(returnCode !== 200, body, heads, returnCode, params);
        }
        return;
    }
    const defaultHeaders = {
        'Accept-CH': 'Sec-CH-UA, Sec-CH-UA-Mobile, Sec-CH-UA-Platform, Sec-CH-UA-Platform-Version, Sec-CH-UA-Full-Version, Sec-CH-UA-Model',
        'Critical-CH': 'Sec-CH-UA-Mobile, Sec-CH-UA-Platform, Sec-CH-UA-Platform-Version',
        'X-Countly': 'api'
    };
    //set provided in configuration headers
    let headers = { ...defaultHeaders };
    if (heads) {
        for (var i in heads) {
            headers[i] = heads[i];
        }
    }
    if (params && params.res && params.res.writeHead && !params.blockResponses) {
        if (!params.res.finished) {
            try {
                params.res.writeHead(returnCode, headers);
            }
            catch (err) {
                log.e(`Error writing header in 'returnRaw' ${err}`);
                params.res.writeHead(returnCode, defaultHeaders);
            }
            if (body) {
                params.res.write(body);
            }
            params.res.end();
        }
        else {
            console.error("Output already closed, can't write more");
            console.trace();
            // Don't dump the full params object — req.body/req.headers can
            // contain credentials, session cookies, or other secrets. Log
            // only the pathname (query string can carry api_key/auth_token).
            console.log({pathname: params.urlParts && params.urlParts.pathname, apiPath: params.apiPath, qstringKeys: params.qstring && Object.keys(params.qstring)});
        }
    }
};

common.returnMessage = function(params, returnCode, message, heads, noResult = false) {
    //serialized once, here, so that an unserializable value throws before any header is written
    var body = stringifyEscaped(noResult && typeof message === 'object' ? message : {result: message});
    params.response = {
        code: returnCode,
        body: body
    };

    if (params && params.APICallback && typeof params.APICallback === 'function') {
        if (!params.blockResponses && (!params.res || !params.res.finished)) {
            if (!params.res) {
                params.res = {};
            }
            params.res.finished = true;
            params.APICallback(returnCode !== 200, JSON.stringify(noResult && typeof message === 'object' ? message : {result: message}), heads, returnCode, params);
        }
        return;
    }
    //set provided in configuration headers
    const defaultHeaders = {
        'Content-Type': 'application/json; charset=utf-8',
        'Accept-CH': 'Sec-CH-UA, Sec-CH-UA-Mobile, Sec-CH-UA-Platform, Sec-CH-UA-Platform-Version, Sec-CH-UA-Full-Version, Sec-CH-UA-Model',
        'Critical-CH': 'Sec-CH-UA-Mobile, Sec-CH-UA-Platform, Sec-CH-UA-Platform-Version',
        'X-Countly': 'api'
    };
    let headers = { ...defaultHeaders };
    var add_headers = (plugins.getConfig("security").api_additional_headers || "").replace(/\r\n|\r|\n/g, "\n").split("\n");
    var parts;
    for (let i = 0; i < add_headers.length; i++) {
        if (add_headers[i] && add_headers[i].length) {
            parts = add_headers[i].split(/:(.+)?/);
            if (parts.length === 3) {
                headers[parts[0]] = parts[1];
            }
        }
    }
    if (heads) {
        for (let i in heads) {
            headers[i] = heads[i];
        }
    }
    if (params && params.app && params.app.plugins && params.app.plugins.allow_access_control_origin && params.req.headers && params.req.headers.origin) {
        var cors_headers = (params.app.plugins.allow_access_control_origin || "").replace(/\r\n|\r|\n/g, "\n").split("\n");
        if (cors_headers.includes(params.req.headers.origin)) {
            headers['Access-Control-Allow-Origin'] = params.req.headers.origin;
        }
    }
    if (params && params.res && params.res.writeHead && !params.blockResponses) {
        if (!params.res.finished) {
            try {
                params.res.writeHead(returnCode, headers);
            }
            catch (err) {
                log.e(`Error writing header in 'returnMessage' ${err}`);
                params.res.writeHead(returnCode, defaultHeaders);
            }
            params.res.write(body);
            params.res.end();
        }
        else {
            console.error("Output already closed, can't write more");
            console.trace();
            // Don't dump the full params object — req.body/req.headers can
            // contain credentials, session cookies, or other secrets. Log
            // only the pathname (query string can carry api_key/auth_token).
            console.log({pathname: params.urlParts && params.urlParts.pathname, apiPath: params.apiPath, qstringKeys: params.qstring && Object.keys(params.qstring)});
        }
    }
};

common.returnOutput = function(params, output, noescape, heads) {
    // The function previously honored params.qstring.noescape — letting any
    // caller disable HTML-entity escaping on the API response by appending
    // ?noescape=1 to the URL. The dashboard relies on returnOutput escaping
    // attacker-controllable strings (crash names, segmentation values, etc)
    // before rendering them with v-html. With ?noescape=1 honored at the
    // qstring level, an attacker could craft a URL that, when loaded by an
    // admin, returned unescaped JSON which then executed as script in
    // v-html sinks (reflected XSS via parameter manipulation).
    //
    // Keep `noescape` as a function argument for internal callers that
    // intentionally bypass escaping (binary, pre-escaped content); never
    // accept it from the request.
    //serialized once, here, so that an unserializable value throws before any header is written
    var body = noescape ? JSON.stringify(output) : stringifyEscaped(output, true);

    params.response = {
        code: 200,
        body: body
    };

    if (params && params.APICallback && typeof params.APICallback === 'function') {
        if (!params.blockResponses && (!params.res || !params.res.finished)) {
            if (!params.res) {
                params.res = {};
            }
            params.res.finished = true;
            params.APICallback(false, output, heads, 200, params);
        }
        return;
    }
    //set provided in configuration headers
    const defaultHeaders = {
        'Content-Type': 'application/json; charset=utf-8',
        'Accept-CH': 'Sec-CH-UA, Sec-CH-UA-Mobile, Sec-CH-UA-Platform, Sec-CH-UA-Platform-Version, Sec-CH-UA-Full-Version, Sec-CH-UA-Model',
        'Critical-CH': 'Sec-CH-UA-Mobile, Sec-CH-UA-Platform, Sec-CH-UA-Platform-Version',
        'X-Countly': 'api'
    };
    let headers = { ...defaultHeaders };
    var add_headers = (plugins.getConfig("security").api_additional_headers || "").replace(/\r\n|\r|\n/g, "\n").split("\n");
    var parts;
    for (let i = 0; i < add_headers.length; i++) {
        if (add_headers[i] && add_headers[i].length) {
            parts = add_headers[i].split(/:(.+)?/);
            if (parts.length === 3) {
                headers[parts[0]] = parts[1];
            }
        }
    }
    if (heads) {
        for (let i in heads) {
            headers[i] = heads[i];
        }
    }

    if (params && params.app && params.app.plugins && params.app.plugins.allow_access_control_origin && params.req.headers && params.req.headers.origin) {
        var cors_headers = (params.app.plugins.allow_access_control_origin || "").replace(/\r\n|\r|\n/g, "\n").split("\n");
        if (cors_headers.includes(params.req.headers.origin)) {
            headers['Access-Control-Allow-Origin'] = params.req.headers.origin;
        }
    }
    if (params && params.res && params.res.writeHead && !params.blockResponses) {
        if (!params.res.finished) {
            try {
                params.res.writeHead(200, headers);
            }
            catch (err) {
                log.e(`Error writing header in 'returnMessage' ${err}`);
                params.res.writeHead(200, defaultHeaders);
            }
            params.res.write(body);
            params.res.end();
        }
        else {
            console.error("Output already closed, can't write more");
            console.trace();
            // Don't dump the full params object — req.body/req.headers can
            // contain credentials, session cookies, or other secrets. Log
            // only the pathname (query string can carry api_key/auth_token).
            console.log({pathname: params.urlParts && params.urlParts.pathname, apiPath: params.apiPath, qstringKeys: params.qstring && Object.keys(params.qstring)});
        }
    }
};
var ipLogger = common.log('ip:api');

common.getIpAddress = function(req) {
    var ipAddress = "";
    if (req) {
        // TODO: add config option to trust x-forwarded-for header
        // or add a configuration option to set trusted proxies
        if (req.headers && ("x-forwarded-for" in req.headers || "x-real-ip" in req.headers)) {
            ipAddress = req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || "";
        }
        else if (req.connection && req.connection.remoteAddress) {
            ipAddress = req.connection.remoteAddress;
        }
        else if (req.socket && req.socket.remoteAddress) {
            ipAddress = req.socket.remoteAddress;
        }
        else if (req.connection && req.connection.socket && req.connection.socket.remoteAddress) {
            ipAddress = req.connection.socket.remoteAddress;
        }
    }
    /* Since x-forwarded-for: client, proxy1, proxy2, proxy3 */
    var ips = ipAddress.split(',');

    if (req?.headers?.['x-real-ip']) {
        ips.push(req.headers['x-real-ip']);
    }

    //if ignoreProxies not setup, use outmost left ip address
    if (!countlyConfig.ignoreProxies || !countlyConfig.ignoreProxies.length) {
        ipLogger.d("From %s found ip %s", ipAddress, ips[0]);
        return stripPort(ips[0]);
    }
    //search for the outmost right ip address ignoring provided proxies
    var ip = "";
    for (var i = ips.length - 1; i >= 0; i--) {
        ips[i] = stripPort(ips[i]);
        var masks = false;
        if (countlyConfig.ignoreProxies && countlyConfig.ignoreProxies.length) {
            masks = countlyConfig.ignoreProxies.some(function(elem) {
                return ips[i].startsWith(elem);
            });
        }
        if (ips[i] !== "127.0.0.1" && (!countlyConfig.ignoreProxies || !masks)) {
            ip = ips[i];
            break;
        }
    }
    ipLogger.d("From %s found ip %s", ipAddress, ip);
    return ip;
};

/**
 *  This function takes ipv4 or ipv6 with possible port, removes port information and returns plain ip address
 *  @param {string} ip - ip address to check for port and return plain ip
 *  @returns {string} plain ip address
 */
function stripPort(ip) {
    var parts = (ip + "").split(".");
    //check if ipv4
    if (parts.length === 4) {
        return ip.split(":")[0].trim();
    }
    else {
        parts = (ip + "").split(":");
        if (parts.length === 9) {
            parts.pop();
        }
        if (parts.length === 8) {
            ip = parts.join(":");
            //remove enclosing [] for ipv6 if they are there
            if (ip[0] === "[") {
                ip = ip.substring(1);
            }
            if (ip[ip.length - 1] === "]") {
                ip = ip.slice(0, -1);
            }
        }
    }
    return (ip + "").trim();
}

common.fillTimeObjectZero = function(params, object, property, increment, isUnique) {
    var tmpIncrement = (increment) ? increment : 1,
        timeObj = params.time;
    if (typeof params.defaultValue !== "undefined") {
        tmpIncrement = params.defaultValue;
    }
    if (!timeObj || !timeObj.yearly || !timeObj.month) {
        return false;
    }

    if (property instanceof Array) {
        for (var i = 0; i < property.length; i++) {
            object['d.' + property[i]] = tmpIncrement;
            object['d.' + timeObj.month + '.' + property[i]] = tmpIncrement;

            // For properties that hold the unique visitor count we store weekly data as well.
            if (isUnique ||
                    property[i].substr(-2) === ("." + common.dbMap.unique) ||
                    property[i] === common.dbMap.unique ||
                    property[i].substr(0, 2) === (common.dbMap.frequency + ".") ||
                    property[i].substr(0, 2) === (common.dbMap.loyalty + ".") ||
                    property[i].substr(0, 3) === (common.dbMap.durations + ".") ||
                    property[i] === common.dbMap.paying) {
                object['d.' + "w" + timeObj.weekly + '.' + property[i]] = tmpIncrement;
            }
        }
    }
    else {
        object['d.' + property] = tmpIncrement;
        object['d.' + timeObj.month + '.' + property] = tmpIncrement;

        if (isUnique || property.substr(-2) === ("." + common.dbMap.unique) ||
                property === common.dbMap.unique ||
                property.substr(0, 2) === (common.dbMap.frequency + ".") ||
                property.substr(0, 2) === (common.dbMap.loyalty + ".") ||
                property.substr(0, 3) === (common.dbMap.durations + ".") ||
                property === common.dbMap.paying) {
            object['d.' + "w" + timeObj.weekly + '.' + property] = tmpIncrement;
        }
    }

    return true;
};

common.fillTimeObjectMonth = function(params, object, property, increment, forceHour) {
    var tmpIncrement = (increment) ? increment : 1,
        timeObj = params.time;

    if (typeof params.defaultValue !== "undefined") {
        tmpIncrement = params.defaultValue;
    }
    if (!timeObj || !timeObj.yearly || !timeObj.month || !timeObj.weekly || !timeObj.day || !timeObj.hour) {
        return false;
    }

    if (property instanceof Array) {
        for (var i = 0; i < property.length; i++) {
            object['d.' + timeObj.day + '.' + property[i]] = tmpIncrement;

            // If the property parameter contains a dot, hourly data is not saved in
            // order to prevent two level data (such as 2012.7.20.TR.u) to get out of control.
            if (forceHour || property[i].indexOf('.') === -1) {
                object['d.' + timeObj.day + '.' + timeObj.hour + '.' + property[i]] = tmpIncrement;
            }
        }
    }
    else {
        object['d.' + timeObj.day + '.' + property] = tmpIncrement;

        if (forceHour || property.indexOf('.') === -1) {
            object['d.' + timeObj.day + '.' + timeObj.hour + '.' + property] = tmpIncrement;
        }
    }

    return true;
};

common.recordCustomMetric = function(params, collection, id, metrics, value, segments, uniques, lastTimestamp) {
    value = value || 1;
    var updateUsersZero = {},
        updateUsersMonth = {},
        tmpSet = {};

    if (metrics) {
        for (let i = 0; i < metrics.length; i++) {
            recordMetric(params, metrics[i], {
                segments: segments,
                value: value,
                unique: (uniques && uniques.indexOf(metrics[i]) !== -1) ? true : false,
                lastTimestamp: lastTimestamp
            },
            tmpSet, updateUsersZero, updateUsersMonth);
        }
    }

    var dbDateIds = common.getDateIds(params);

    if (Object.keys(updateUsersZero).length || Object.keys(tmpSet).length) {
        var update = {
            $set: {
                m: dbDateIds.zero,
                a: params.app_id + ""
            }
        };
        if (Object.keys(updateUsersZero).length) {
            update.$inc = updateUsersZero;
        }
        if (Object.keys(tmpSet).length) {
            update.$addToSet = {};
            for (let i in tmpSet) {
                update.$addToSet[i] = {$each: tmpSet[i]};
            }
        }
        common.writeBatcher.add(collection, id + "_" + dbDateIds.zero, update);

    }
    if (Object.keys(updateUsersMonth).length) {
        common.writeBatcher.add(collection, id + "_" + dbDateIds.month, {
            $set: {
                m: dbDateIds.month,
                a: params.app_id + ""
            },
            '$inc': updateUsersMonth
        });
    }
};

common.setCustomMetric = function(params, collection, id, metrics, value, segments, uniques, lastTimestamp) {
    value = value || 0;
    params.defaultValue = value || 0;
    var updateUsersZero = {},
        updateUsersMonth = {},
        tmpSet = {};

    if (metrics) {
        for (let i = 0; i < metrics.length; i++) {
            recordMetric(params, metrics[i], {
                segments: segments,
                value: value,
                unique: (uniques && uniques.indexOf(metrics[i]) !== -1) ? true : false,
                lastTimestamp: lastTimestamp
            },
            tmpSet, updateUsersZero, updateUsersMonth);
        }
    }

    var dbDateIds = common.getDateIds(params);

    if (Object.keys(updateUsersZero).length || Object.keys(tmpSet).length) {
        updateUsersZero = updateUsersZero || {};
        updateUsersZero.m = dbDateIds.zero;
        updateUsersZero.a = params.app_id + "";

        var update = {
            $set: updateUsersZero
        };

        if (Object.keys(tmpSet).length) {
            update.$addToSet = {};
            for (let i in tmpSet) {
                update.$addToSet[i] = {$each: tmpSet[i]};
            }
        }
        common.writeBatcher.add(collection, id + "_" + dbDateIds.zero, update);

    }
    if (Object.keys(updateUsersMonth).length) {
        updateUsersMonth.m = dbDateIds.month;
        updateUsersMonth.a = params.app_id + "";
        common.writeBatcher.add(collection, id + "_" + dbDateIds.month, {
            $set: updateUsersMonth
        });
    }
};

common.recordCustomMeasurement = function(params, collection, id, metrics, value, segments) {
    value = value || 1;
    var updateUsersZero = {},
        updateTotal = {},
        updateMin = {},
        updateMax = {},
        tmpSet = {};

    if (metrics) {
        for (let i = 0; i < metrics.length; i++) {

            if (value !== 0) {
                recordMetric(params, metrics[i] + "_total", {
                    segments: segments,
                    value: value
                },
                tmpSet, updateUsersZero, updateTotal);
            }

            recordMetric(params, metrics[i] + "_count", {
                segments: segments,
                value: 1
            },
            tmpSet, updateUsersZero, updateTotal);

            recordMetric(params, metrics[i] + "_min", {
                segments: segments,
                value: value
            },
            tmpSet, updateUsersZero, updateMin);

            recordMetric(params, metrics[i] + "_max", {
                segments: segments,
                value: value
            },
            tmpSet, updateUsersZero, updateMax);
        }
    }

    var dbDateIds = common.getDateIds(params);
    var update = {};

    if (Object.keys(updateTotal).length) {
        update.$inc = updateTotal;
    }
    if (Object.keys(updateMin).length) {
        update.$min = updateMin;
    }
    if (Object.keys(updateMax).length) {
        update.$max = updateMax;
    }

    if (Object.keys(update).length) {
        update.$set = {
            m: dbDateIds.month,
            a: params.app_id + ""
        };
        common.writeBatcher.add(collection, id + "_" + dbDateIds.month, update);
    }
};

common.recordMetric = function(params, props) {
    var updateUsersZero = {},
        updateUsersMonth = {},
        tmpSet = {};

    for (let i in props.metrics) {
        // a key off a stored document or a parsed payload can be a prototype
        // member name; writing through one would reach Object.prototype
        if (common.isForbiddenFieldName(i)) {
            continue;
        }
        props.metrics[i].value = props.metrics[i].value || 1;
        recordMetric(params, i, props.metrics[i], tmpSet, updateUsersZero, updateUsersMonth);
    }

    var dbDateIds = common.getDateIds(params);

    if (Object.keys(updateUsersZero).length || Object.keys(tmpSet).length) {
        var update = {
            $set: {
                m: dbDateIds.zero,
                a: params.app_id + ""
            }
        };
        if (Object.keys(updateUsersZero).length) {
            update.$inc = updateUsersZero;
        }
        if (Object.keys(tmpSet).length) {
            update.$addToSet = {};
            for (let i in tmpSet) {
                update.$addToSet[i] = {$each: tmpSet[i]};
            }
        }
        common.writeBatcher.add(props.collection, props.id + "_" + dbDateIds.zero, update);
    }
    if (Object.keys(updateUsersMonth).length) {
        common.writeBatcher.add(props.collection, props.id + "_" + dbDateIds.month, {
            $set: {
                m: dbDateIds.month,
                a: params.app_id + ""
            },
            '$inc': updateUsersMonth
        });
    }
};

/**
* Record specific metric
* @param {Params} params - params object
* @param {string} metric - metric to record
* @param {object} props - properties of a metric defining how to record it
* @param {object} tmpSet - object with already set meta properties
* @param {object} updateUsersZero - object with already set update for zero docs
* @param {object} updateUsersMonth - object with already set update for months docs
**/
function recordMetric(params, metric, props, tmpSet, updateUsersZero, updateUsersMonth) {
    var zeroObjUpdate = [],
        monthObjUpdate = [];
    if (props.unique) {
        if (props.lastTimestamp) {
            var currDate = common.getDate(params.time.timestamp, params.appTimezone),
                lastDate = common.getDate(props.lastTimestamp, params.appTimezone),
                secInMin = (60 * (currDate.minutes())) + currDate.seconds(),
                secInHour = (60 * 60 * (currDate.hours())) + secInMin,
                secInMonth = (60 * 60 * 24 * (currDate.date() - 1)) + secInHour,
                secInYear = (60 * 60 * 24 * (common.getDOY(params.time.timestamp, params.appTimezone) - 1)) + secInHour;

            if (props.lastTimestamp < (params.time.timestamp - secInMin)) {
                updateUsersMonth['d.' + params.time.day + '.' + params.time.hour + '.' + metric] = props.value;
            }

            if (props.lastTimestamp < (params.time.timestamp - secInHour)) {
                updateUsersMonth['d.' + params.time.day + '.' + metric] = props.value;
            }

            if (lastDate.year() + "" === params.time.yearly + "" &&
                    Math.ceil(lastDate.format("DDD") / 7) < params.time.weekly) {
                updateUsersZero["d.w" + params.time.weekly + '.' + metric] = props.value;
            }

            if (props.lastTimestamp < (params.time.timestamp - secInMonth)) {
                updateUsersZero['d.' + params.time.month + '.' + metric] = props.value;
            }

            if (props.lastTimestamp < (params.time.timestamp - secInYear)) {
                updateUsersZero['d.' + metric] = props.value;
            }
        }
        else {
            common.fillTimeObjectZero(params, updateUsersZero, metric, props.value, true);
            common.fillTimeObjectMonth(params, updateUsersMonth, metric, props.value);
        }
    }
    else {
        //zeroObjUpdate.push(metric);
        monthObjUpdate.push(metric);
    }
    if (props.segments) {
        for (var j in props.segments) {
            if (Array.isArray(props.segments[j])) {
                for (var k = 0; k < props.segments[j].length; k++) {
                    recordSegmentMetric(params, metric, j, props.segments[j][k], props, tmpSet, updateUsersZero, updateUsersMonth, zeroObjUpdate, monthObjUpdate);
                }
            }
            else if (props.segments[j]) {
                recordSegmentMetric(params, metric, j, props.segments[j], props, tmpSet, updateUsersZero, updateUsersMonth, zeroObjUpdate, monthObjUpdate);
            }
        }
    }

    common.fillTimeObjectZero(params, updateUsersZero, zeroObjUpdate, props.value);
    common.fillTimeObjectMonth(params, updateUsersMonth, monthObjUpdate, props.value);
}

/**
* Whether a string, used as a MongoDB field name, would name a member of
* Object.prototype. Such a name survives storage as a literal field and, when the
* document is later walked with for...in and merged, writes into the prototype of
* the process. Segmentation values, metric values and event keys all become field
* names, so each is checked against this before use.
* @param {string} name - the candidate field name
* @returns {boolean} true when the name must not be used as a field name as-is
**/
common.isForbiddenFieldName = function(name) {
    return name === "__proto__" || name === "constructor" || name === "prototype";
};

/**
* Record specific metric segment
* @param {Params} params - params object
* @param {string} metric - metric to record
* @param {string} name - name of the segment to record
* @param {string} val - value of the segment to record
* @param {object} props - properties of a metric defining how to record it
* @param {object} tmpSet - object with already set meta properties
* @param {object} updateUsersZero - object with already set update for zero docs
* @param {object} updateUsersMonth - object with already set update for months docs
* @param {Array<string>} zeroObjUpdate - segments to fill for for zero docs
* @param {Array<string>} monthObjUpdate - segments to fill for months docs
**/
function recordSegmentMetric(params, metric, name, val, props, tmpSet, updateUsersZero, updateUsersMonth, zeroObjUpdate, monthObjUpdate) {
    var escapedMetricKey = name.replace(/^\$/, "").replace(/\./g, ":");
    var escapedMetricVal = (val + "").replace(/^\$/, "").replace(/\./g, ":");
    //escapedMetricVal is used below as a component of a d.<...> field name, so a
    //value naming an Object.prototype member is prefixed the way forbidden day
    //numbers already are
    if (common.isForbiddenFieldName(escapedMetricVal)) {
        escapedMetricVal = "[CLY]" + escapedMetricVal;
    }
    if (!tmpSet["meta." + escapedMetricKey]) {
        tmpSet["meta." + escapedMetricKey] = [];
    }
    tmpSet["meta." + escapedMetricKey].push(escapedMetricVal);
    var recordHourly = (props.hourlySegments && props.hourlySegments.indexOf(name) !== -1) ? true : false;
    if (props.unique) {
        if (props.lastTimestamp) {
            var currDate = common.getDate(params.time.timestamp, params.appTimezone),
                lastDate = common.getDate(props.lastTimestamp, params.appTimezone),
                secInMin = (60 * (currDate.minutes())) + currDate.seconds(),
                secInHour = (60 * 60 * (currDate.hours())) + secInMin,
                secInMonth = (60 * 60 * 24 * (currDate.date() - 1)) + secInHour,
                secInYear = (60 * 60 * 24 * (common.getDOY(params.time.timestamp, params.appTimezone) - 1)) + secInHour;

            if (props.lastTimestamp < (params.time.timestamp - secInMin)) {
                updateUsersMonth['d.' + params.time.day + '.' + params.time.hour + '.' + escapedMetricVal + '.' + metric] = props.value;
            }

            if (props.lastTimestamp < (params.time.timestamp - secInHour)) {
                updateUsersMonth['d.' + params.time.day + '.' + escapedMetricVal + '.' + metric] = props.value;
            }

            if (lastDate.year() + "" === params.time.yearly + "" &&
                    Math.ceil(lastDate.format("DDD") / 7) < params.time.weekly) {
                updateUsersZero["d.w" + params.time.weekly + '.' + escapedMetricVal + '.' + metric] = props.value;
            }

            if (props.lastTimestamp < (params.time.timestamp - secInMonth)) {
                updateUsersZero['d.' + params.time.month + '.' + escapedMetricVal + '.' + metric] = props.value;
            }

            if (props.lastTimestamp < (params.time.timestamp - secInYear)) {
                updateUsersZero['d.' + escapedMetricVal + '.' + metric] = props.value;
            }
        }
        else {
            common.fillTimeObjectZero(params, updateUsersZero, escapedMetricVal + '.' + metric, props.value, true);
            common.fillTimeObjectMonth(params, updateUsersMonth, escapedMetricVal + '.' + metric, props.value, recordHourly);
        }
    }
    else {
        if (recordHourly) {
            //common.fillTimeObjectZero(params, updateUsersZero, escapedMetricVal + '.' + metric, props.value);
            common.fillTimeObjectMonth(params, updateUsersMonth, escapedMetricVal + '.' + metric, props.value, recordHourly);
        }
        else {
            //zeroObjUpdate.push(escapedMetricVal + "." + metric);
            monthObjUpdate.push(escapedMetricVal + "." + metric);
        }
    }
}


common.getDateIds = function(params) {
    if (!params || !params.time) {
        return {
            zero: "0000:0",
            month: "0000:1"
        };
    }

    return {
        zero: params.time.yearly + ":0",
        month: params.time.yearly + ":" + params.time.month
    };
};

common.getDiff = function(moment1, moment2, measure) {
    var divider = 1;
    switch (measure) {
    case "minutes":
        divider = 60;
        break;
    case "hours":
        divider = 60 * 60;
        break;
    case "days":
        divider = 60 * 60 * 24;
        break;
    case "weeks":
        divider = 60 * 60 * 24 * 7;
        break;
    }
    return Math.floor((moment1.unix() - moment2.unix()) / divider);
};

common.versionCompare = function(v1, v2, options) {
    var delimiter = (options && options.delimiter) || ":";

    /**
    * Parses a version string into an object we can process more easily
    * @param {string} s - version string
    * @returns {object} - a version object
    */
    function parseVersion(s) {
        var ob = {},
            build_metadata_index = s.indexOf("+"),
            prerelease_identifier_index = s.indexOf("-");

        // if - appears after +, just use the whole thing as a build metadata identifier
        if ((build_metadata_index !== -1) && (prerelease_identifier_index > build_metadata_index)) {
            prerelease_identifier_index = -1;
        }

        if (build_metadata_index !== -1) {
            ob.build_metadata = s.slice(build_metadata_index + 1);
            s = s.slice(0, build_metadata_index);
        }

        if (prerelease_identifier_index !== -1) {
            ob.prerelease_identifier = s.slice(prerelease_identifier_index + 1);
            s = s.slice(0, prerelease_identifier_index);
        }

        // if it's all decimal digits, parse as number; else, it's a string
        ob.parts = s.split(delimiter).map(function(rawPart) {
            return /^[0-9]+$/.test(rawPart) ? parseInt(rawPart) : rawPart;
        });

        return ob;
    }

    v1 = parseVersion(v1);
    v2 = parseVersion(v2);

    var minPartsLength = Math.min(v1.parts.length, v2.parts.length);
    var compareParts = 0;

    for (var i = 0; i < minPartsLength; i++) {
        var p1 = v1.parts[i],
            p2 = v2.parts[i];

        // if both parts aren't numbers, we'll compare them as strings
        if ((typeof p1 !== "number") || (typeof p1 !== typeof p2)) {
            p1 = p1.toString();
            p2 = p2.toString();
        }

        if (p1 !== p2) {
            compareParts = (p1 < p2) ? -1 : 1;
            break;
        }
    }

    // if the compared parts are equal but...
    if (compareParts === 0) {
        // only one of them has a prerelease identifier, it is the smaller one
        if ((v1.prerelease_identifier === undefined) !== (v2.prerelease_identifier === undefined)) {
            return (v1.prerelease_identifier !== undefined) ? -1 : 1;
        }
        // one has less parts, it is the smaller one
        else if (v1.parts.length !== v2.parts.length) {
            return (v1.parts.length < v2.parts.length) ? -1 : 1;
        }
    }

    return compareParts;
};

/**
 * Parse app_version into major, minor, patch components
 * @param {string|number} version - The version to parse
 * @returns {object} Object containing major, minor, patch, original version, and success flag
 */
common.parseAppVersion = function(version) {
    try {
        if (typeof version !== 'string') {
            version = String(version);
        }

        const isValid = semver.valid(semver.coerce(version, {includePrerelease: true}));
        if (isValid) {
            const versionObj = semver.parse(semver.coerce(version, {includePrerelease: true}));
            if (versionObj) {
                return {
                    major: versionObj.major,
                    minor: versionObj.minor,
                    patch: versionObj.patch,
                    prerelease: versionObj.prerelease,
                    build: versionObj.build,
                    original: version,
                    success: true
                };
            }
        }
    }
    catch {
        // Silently catch any errors from semver library
        // console.error('Error parsing app version:', error);
    }

    // Return only original version with success=false if parsing fails or throws an exception
    return {
        original: version,
        success: false
    };
};

/**
 *  Check if a version string follows some kind of scheme (there is only semantic versioning (semver) for now)
 *  @param {string} inpVersion - an app version string
 *  @returns {array} [regex.exec result, version scheme name]
 */
common.checkAppVersion = function(inpVersion) {
    // Regex is from https://semver.org/#is-there-a-suggested-regular-expression-regex-to-check-a-semver-string
    const semverRgx = /(^v?)(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
    // Half semver is similar to semver but with only one dot
    const halfSemverRgx = /(^v?)(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

    let execResult = semverRgx.exec(inpVersion);

    if (execResult) {
        return [execResult, 'semver'];
    }

    execResult = halfSemverRgx.exec(inpVersion);

    if (execResult) {
        return [execResult, 'halfSemver'];
    }

    return [null, null];
};

/**
 *  Transform a version string so it will be numerically correct when sorted
 *  For example '1.10.2' will be transformed to '100001.100010.100002'
 *  So when sorted ascending it will come after '1.2.0' ('100001.100002.100000')
 *  @param {string} inpVersion - an app version string
 *  @returns {string} the transformed app version
 *  @note Imported and moved from @module plugins/crashes/api/parts/version (which has now been deprecated)
 */
common.transformAppVersion = function(inpVersion) {
    const [execResult, versionScheme] = common.checkAppVersion(inpVersion);

    if (execResult === null) {
        // Version string does not follow any scheme, just return it
        return inpVersion;
    }

    // Mark version parts based on semver scheme
    let prefixIdx = 1;
    let majorIdx = 2;
    let minorIdx = 3;
    let patchIdx = 4;
    let preReleaseIdx = 5;
    let buildIdx = 6;

    if (versionScheme === 'halfSemver') {
        patchIdx -= 1;
        preReleaseIdx -= 1;
        buildIdx -= 1;
    }

    let transformed = '';
    // Rejoin version parts to a new string
    for (let idx = prefixIdx; idx < buildIdx; idx += 1) {
        let part = execResult[idx];

        if (part) {
            if (idx >= majorIdx && idx <= patchIdx) {
                part = 100000 + parseInt(part, 10);
            }

            if (idx >= minorIdx && idx <= patchIdx) {
                part = '.' + part;
            }

            if (idx === preReleaseIdx) {
                part = '-' + part;
            }

            if (idx === buildIdx) {
                part = '+' + part;
            }

            transformed += part;
        }
    }

    return transformed;
};


common.adjustTimestampByTimezone = function(ts, tz) {
    var d = moment();
    if (tz) {
        d.tz(tz);
    }
    return ts + (d.utcOffset() * 60);
};

common.dot = function(obj, is, value) {
    if (typeof is === 'string') {
        return common.dot(obj, is.split('.'), value);
    }
    else if (is.length === 1 && value !== undefined) {
        obj[is[0]] = value;
        return value;
    }
    else if (is.length === 0) {
        return obj;
    }
    else if (!obj) {
        return obj;
    }
    else {
        return common.dot(obj[is[0]], is.slice(1), value);
    }
};

common.equal = function(a, b, checkFromA) {
    if (a === b) {
        return true;
    }
    else if (typeof a !== typeof b) {
        return false;
    }
    else if ((a === null && b !== null) || (a !== null && b === null)) {
        return false;
    }
    else if ((a === undefined && b !== undefined) || (a !== undefined && b === undefined)) {
        return false;
    }
    else if (typeof a === 'object') {
        if (!checkFromA && Object.keys(a).length !== Object.keys(b).length) {
            return false;
        }
        for (let k in a) {
            if (a[k] !== b[k]) {
                return false;
            }
        }
        return true;
    }
    else {
        return false;
    }
};

common.o = function() {
    var o = {};
    for (var i = 0; i < arguments.length; i += 2) {
        o[arguments[i]] = arguments[i + 1];
    }
    return o;
};

common.indexOf = function(array, property, value) {
    for (var i = 0; i < array.length; i += 1) {
        if (array[i][property] === value) {
            return i;
        }
    }
    return -1;
};

common.optional = function(module, options) {
    try {
        if (module[0] in {'.': 1}) {
            module = process.cwd() + module.substr(1);
        }
        return require(module);
    }
    catch (err) {
        if (err.code !== 'MODULE_NOT_FOUND' && options && options.rethrow) {
            throw err;
        }
    }
    return null;
};

common.checkPromise = function(func, count, interval) {
    return new Promise((resolve, reject) => {
        /**
        * Check promise
        **/
        function check() {
            if (func()) {
                resolve();
            }
            else if (count <= 0) {
                reject('Timed out');
            }
            else {
                count--;
                setTimeout(check, interval);
            }
        }
        check();
    });
};

/**
 * MongoDB query operators that allow arbitrary server-side JavaScript
 * execution. These have no legitimate use in a user-supplied query and
 * are rejected outright (never stripped) wherever a query enters the API.
 *
 *   $where        — evaluates a JS function on every doc; supports
 *                   `while(true){}` DoS and timing-based exfiltration.
 *   $function     — Mongo 4.4+ server-side JS execution.
 *   $accumulator  — server-side JS aggregation execution.
 *
 * $expr is intentionally NOT listed: it executes no JS by itself and has
 * legitimate uses (e.g. cross-field comparisons). The walk below still
 * descends into a $expr sub-expression, so a $function/$accumulator/$where
 * nested inside $expr is still detected.
 */
common.UNSAFE_MONGO_OPERATORS = ["$where", "$function", "$accumulator"];

/**
 * Sentinel returned by findUnsafeMongoOperator when a query is nested deeper
 * than the recursion cap. Not a real operator; treated as a rejection.
 */
common.UNSAFE_QUERY_TOO_DEEP = "$__nestedTooDeep";

/**
 * Turn a findUnsafeMongoOperator() result into a client-safe error message.
 * Maps the too-deep sentinel to a clear message instead of leaking it as an
 * "operator" name. Use this at every site that rejects on findUnsafeMongoOperator.
 *
 * @param {string} bad - the value returned by common.findUnsafeMongoOperator
 * @returns {string} a client-safe error message
 */
common.unsafeQueryError = function(bad) {
    if (bad === common.UNSAFE_QUERY_TOO_DEEP) {
        return "Query is nested too deeply";
    }
    return "Query contains disallowed operator: " + bad;
};

/**
 * Recursively search an already-parsed query object for any operator in
 * common.UNSAFE_MONGO_OPERATORS. Returns the name of the first offending
 * operator found, or null if the query is clean.
 *
 * Only object KEYS are inspected — operators are always keys, never
 * values — so a string value that merely contains "$where" is not a false
 * positive. Detection runs on the decoded object, so it cannot be evaded
 * by JSON unicode-escaping the operator key (e.g. "$where").
 *
 * @param {*} query - parsed query (any depth)
 * @returns {string|null} the offending operator name, or null
 */
common.findUnsafeMongoOperator = function(query) {
    var BLOCKED = common.UNSAFE_MONGO_OPERATORS;
    // Cap recursion so a deeply nested payload cannot overflow the stack
    // (a DoS in the very check meant to block DoS). Real queries are shallow;
    // anything past this depth is rejected via the TOO_DEEP sentinel.
    var MAX_DEPTH = 100;
    var found = null;
    /**
     * Recursive walk that records the first blocked operator key (or the
     * too-deep sentinel).
     * @param {*} v - current node
     * @param {number} depth - current recursion depth
     * @returns {void}
     */
    function walk(v, depth) {
        if (found || !v || typeof v !== "object") {
            return;
        }
        if (depth > MAX_DEPTH) {
            found = common.UNSAFE_QUERY_TOO_DEEP;
            return;
        }
        if (Array.isArray(v)) {
            for (var ai = 0; ai < v.length && !found; ai++) {
                walk(v[ai], depth + 1);
            }
            return;
        }
        for (var bi = 0; bi < BLOCKED.length; bi++) {
            if (Object.prototype.hasOwnProperty.call(v, BLOCKED[bi])) {
                found = BLOCKED[bi];
                return;
            }
        }
        for (var k in v) {
            if (found) {
                break;
            }
            if (Object.prototype.hasOwnProperty.call(v, k)) {
                walk(v[k], depth + 1);
            }
        }
    }
    walk(query, 0);
    return found;
};

/**
 * Parse and validate a user-supplied MongoDB query received at an API
 * endpoint. Accepts either a JSON string (as queries arrive on the wire)
 * or an already-parsed object. The query is validated as a decoded object
 * and is NEVER modified — it is either accepted exactly as submitted or
 * rejected as a whole:
 *
 *   - empty / null / undefined        -> { query: {} }
 *   - invalid JSON string             -> { error: "Invalid query JSON" }
 *   - not an object                   -> { error: "Query must be an object" }
 *   - contains a disallowed operator  -> { error: "Query contains disallowed operator: $where" }
 *   - otherwise                       -> { query: <parsed object> }
 *
 * Callers run result.query exactly as submitted, or return result.error to
 * the client. The query is never silently rewritten, so its meaning cannot
 * change between what the caller sent and what runs.
 *
 * Note: this uses JSON.parse. Endpoints that accept extended JSON (EJSON,
 * e.g. dbviewer with ObjectIds) should parse with EJSON themselves and
 * then validate the parsed object via common.findUnsafeMongoOperator.
 *
 * @param {string|object} raw - the raw query parameter
 * @returns {{query: object}|{error: string}} result
 */
common.parseUserQuery = function(raw) {
    var query = raw;
    if (typeof raw === "string") {
        if (raw.length === 0) {
            return { query: {} };
        }
        try {
            query = JSON.parse(raw);
        }
        catch {
            return { error: "Invalid query JSON" };
        }
    }
    if (query === null || typeof query === "undefined") {
        return { query: {} };
    }
    if (typeof query !== "object" || Array.isArray(query)) {
        return { error: "Query must be an object" };
    }
    var bad = common.findUnsafeMongoOperator(query);
    if (bad) {
        return { error: common.unsafeQueryError(bad) };
    }
    return { query: query };
};

/**
 * Keep a request parameter out of the shape Mongo reads as a query expression.
 *
 * An object in a value position is read as an operator document rather than as
 * the value it stands in for, so `{"view": {"$ne": null}}` turns an equality
 * match on one document into a match on many: rows the endpoint never meant to
 * return, and no bound left on how much it has to scan.
 *
 * Arrays go the same way. Whether a structure is pre-parsed at all depends on the
 * request's content type, so an endpoint that wants one cannot rely on receiving
 * it already parsed and has to accept the json text regardless - a form encoded
 * caller sends exactly that today. Scalarizing both keeps one rule rather than
 * one rule and an exception.
 *
 * Applied to what comes in off the request. Internal callers build a qstring
 * themselves and pass structures on purpose.
 *
 * @param {any} value - one value from a parsed request
 * @returns {any} the value unchanged when it is a scalar, else its JSON text
 */
common.asRequestScalar = function(value) {
    if (value === null || typeof value !== "object") {
        return value;
    }
    try {
        return JSON.stringify(value);
    }
    catch {
        //a parsed body cannot be circular, but never hand a handler an object
        //just because stringifying failed
        return "";
    }
};

/**
 * Build a short, log-safe label identifying the request's endpoint, for use in
 * log messages (e.g. query-rejection logs). Returns the request path plus the
 * `method` query param when present, e.g. " [/i/app_users/delete]" or
 * " [/o method=logs]", or "" when no context is available. The query string is
 * dropped (apart from method) so request api_key etc. are not written to logs.
 *
 * @param {object} [params] - request params object (may be null/undefined)
 * @returns {string} bracketed endpoint label with a leading space, or ""
 */
common.reqInfo = function(params) {
    var ctx = "";
    if (params) {
        var reqPath = params.href ? ("" + params.href).split("?")[0] : "";
        var reqMethod = (params.qstring && params.qstring.method) ? " method=" + params.qstring.method : "";
        ctx = (reqPath + reqMethod).trim();
    }
    return ctx ? " [" + ctx + "]" : "";
};

/**
 * Remove the request's own authentication parameters from an object that is about
 * to be stored. api_key and auth_token are both accepted as request parameters
 * (see api/utils/rights.js), so a handler that keeps input it does not recognise
 * persists the caller's credential, and a document read back later hands that
 * credential to everyone allowed to read it.
 *
 * Top level only, and deliberately so. That is where a copy of the request puts
 * them. A value the caller nested inside their own payload is their own to
 * disclose, and descending to arbitrary depth would mean guessing at shapes.
 *
 * This is not a substitute for only storing declared fields. It is the floor: a
 * handler that cannot enumerate its own shape can still refuse to keep a
 * credential.
 *
 * @param {object} doc - the object about to be written, mutated in place
 * @returns {object} the same object, so it can be used inline
 */
common.stripRequestCredentials = function(doc) {
    if (doc && typeof doc === "object") {
        delete doc.api_key;
        delete doc.auth_token;
    }
    return doc;
};

/**
 * Add the removal of stored request credentials to an update document.
 *
 * stripRequestCredentials keeps a credential out of a document being written, which
 * does nothing for one already saved: an update sends $set, and a field absent from
 * $set is left exactly as it was. So a document created before that helper existed
 * keeps handing out the credential until something removes it, and the update that
 * would have been the natural moment to do so does not.
 *
 * Use together with stripRequestCredentials, never instead of it. The strip is what
 * makes this legal: MongoDB refuses an update naming the same field in $set and
 * $unset, so the fields have to be gone from the document first.
 *
 * @param {Object<string, any>} update - the update document, e.g. {$set: doc}
 * @returns {Object<string, any>} the same update, with the credentials unset
 */
common.unsetRequestCredentials = function(update) {
    update = update || {};
    update.$unset = Object.assign({}, update.$unset, {api_key: "", auth_token: ""});
    return update;
};

common.clearClashingQueryOperations = function(query) {
    var map = {};
    var field;
    for (var opp in query) {
        for (field in query[opp]) {
            map[field] = (map[field] || 0) + 1;
        }
    }
    var badPaths = [];
    var allPaths = Object.keys(map);
    for (var z = 0; z < allPaths.length; z++) {
        for (var p = z + 1; p < allPaths.length; p++) {
            if (allPaths[z].startsWith(allPaths[p] + ".")) {
                map[allPaths[z]]++;
                map[allPaths[p]]++;
            }
        }
    }

    for (var fieldPath in map) {
        if (map[fieldPath] > 1) {
            badPaths.push(fieldPath);
        }
    }
    if (badPaths.length > 0) {
        var droppedOp = [];
        var st = JSON.stringify(query);

        for (var op in query) {
            for (field in query[op]) {
                if (badPaths.indexOf(field) > -1) {
                    droppedOp.push("{" + op + ":{" + field + ":" + JSON.stringify(query[op][field]) + "}}");
                    delete query[op][field];

                    if (Object.keys(query[op]).length === 0) {

                        delete query[op];
                    }
                }
            }
        }
        console.log("Conflicting operations. Query:" + st + " OPS:" + droppedOp.join(",") + " Resulted query:" + JSON.stringify(query));
    }
    return query;

};

common.updateAppUser = function(params, update, no_meta, callback) {
    //backwards compatability
    if (typeof no_meta === "function") {
        callback = no_meta;
        no_meta = false;
    }
    if (Object.keys(update).length) {
        for (var i in update) {
            if (i.indexOf("$") !== 0) {
                let err = "Unkown modifier " + i + " in " + update + " for " + params.href;
                console.log(err);
                if (callback) {
                    callback(err);
                }
                return;
            }
        }

        var user = params.app_user || {};

        if (!params.qstring.device_id && typeof user.did === "undefined") {
            let err = "Device id is not provided for" + params.href;
            console.log(err);
            if (callback) {
                callback(err);
            }
            return;
        }

        if (!no_meta && !params.qstring.no_meta) {
            if (typeof user.fac === "undefined") {
                if (!update.$set) {
                    update.$set = {};
                }
                if (!update.$set.fac) {
                    if (user.fs && user.fs < params.time.timestamp) {
                        update.$set.fac = user.fs;
                    }
                    else {
                        update.$set.fac = params.time.timestamp;
                    }
                }
                update.$set.first_sync = Math.round(Date.now() / 1000);
            }

            if (typeof user.lac === "undefined" || (user.lac + "").length === 13 || user.lac < params.time.timestamp) {
                if (!update.$set) {
                    update.$set = {};
                }
                if (!update.$set.lac) {
                    update.$set.lac = params.time.timestamp;
                }
                update.$set.last_sync = Math.round(Date.now() / 1000);
                update.$set.lu = new Date();
            }

            if (!user.sdk) {
                user.sdk = {};
            }

            if (params.qstring.sdk_name && params.qstring.sdk_name !== user.sdk.name) {
                if (!update.$set) {
                    update.$set = {};
                }
                update.$set["sdk.name"] = params.qstring.sdk_name;
            }
            if (params.qstring.sdk_version && params.qstring.sdk_version !== user.sdk.version) {
                if (!update.$set) {
                    update.$set = {};
                }
                update.$set["sdk.version"] = params.qstring.sdk_version;
            }

            if (plugins.getConfig("api", params.app && params.app.plugins, true).prevent_duplicate_requests && user.last_req !== params.request_hash) {
                if (!update.$set) {
                    update.$set = {};
                }
                update.$set.last_req = params.request_hash;
                if (params.href && user.last_req_get !== params.href) {
                    update.$set.last_req_get = (params.href + "") || "";
                }
                if (params.req && params.req.body && user.last_req_post !== params.req.body) {
                    update.$set.last_req_post = (params.req.body + "") || "";
                }
                if (!user.req_count || user.req_count < 100) {
                    if (!update.$inc) {
                        update.$inc = {};
                    }
                    update.$inc.req_count = 1;
                }
            }
        }

        if (params.qstring.device_id && user.did !== params.qstring.device_id) {
            if (!update.$set) {
                update.$set = {};
            }
            if (!update.$set.did) {
                update.$set.did = params.qstring.device_id;
            }
        }

        //store device type and mark users as know by custome device id
        if (params.qstring.t && typeof user.t !== params.qstring.t) {
            if (!update.$set) {
                update.$set = {};
            }
            if (!update.$set.t) {
                update.$set.t = params.qstring.t;
            }
            if (params.qstring.t + "" === "0" && !user.hasInfo) {
                update.$set.hasInfo = true;
            }
        }
        else if (user.merges && !user.hasInfo) {
            if (!update.$set) {
                update.$set = {};
            }
            if (typeof update.$set.hasInfo === "undefined") {
                update.$set.hasInfo = true;
            }
        }

        //store user's timezone offset too
        if (params.qstring.tz && typeof user.tz !== params.qstring.tz) {
            if (!update.$set) {
                update.$set = {};
            }
            if (!update.$set.tz) {
                update.$set.tz = params.qstring.tz;
            }
        }
        if (params.app_user.uid && !(update && update.$set && update.$set.uid)) {
            update.$setOnInsert = update.$setOnInsert || {};
            update.$setOnInsert.uid = params.app_user.uid;
        }

        if (params.app_user.did && !(update && update.$set && update.$set.did)) {
            update.$setOnInsert = update.$setOnInsert || {};
            update.$setOnInsert.did = params.app_user.did;
        }

        if (callback) {
            common.db.collection('app_users' + params.app_id).findAndModify({'_id': params.app_user_id}, {}, common.clearClashingQueryOperations(update), {
                new: true,
                upsert: true,
                skipDataMasking: true
            }, function(err, res) {
                if (!err && res && res.value) {
                    params.app_user = res.value;
                }
                callback(err, res);
            });
        }
        else {
            // using updateOne costs less than findAndModify, so we should use this 
            // when acknowledging writes and updated information is not relevant (aka callback is not passed)
            common.db.collection('app_users' + params.app_id).updateOne({'_id': params.app_user_id}, common.clearClashingQueryOperations(update), {upsert: true}, function() {});
        }
    }
    else if (callback) {
        callback();
    }
};

common.processCarrier = function(metrics) {
    // Initialize metrics if undefined
    metrics = metrics || {};
    if (metrics._carrier) {
        var carrier = metrics._carrier + "";

        //random hash without spaces
        if ((carrier.length === 16 && carrier.indexOf(" ") === -1)) {
            delete metrics._carrier;
        }

        // Since iOS 16.04 carrier returns value "--", interpret as Unknown by deleting
        if (carrier === "--") {
            delete metrics._carrier;
        }

        //random code
        if ((carrier.length === 5 || carrier.length === 6) && /^[0-9]+$/.test(carrier)) {
            //check if mcc and mnc match some operator
            var arr = mcc_mnc_list.filter({ mccmnc: carrier });
            if (arr && arr.length && (arr[0].brand || arr[0].operator)) {
                carrier = arr[0].brand || arr[0].operator;
            }
            else {
                delete metrics._carrier;
            }
        }

        carrier = carrier.replace(/\w\S*/g, function(txt) {
            return txt.charAt(0).toUpperCase() + txt.substr(1).toLowerCase();
        });

        metrics._carrier = carrier;
    }
    metrics._carrier = metrics._carrier ? metrics._carrier : "Unknown";
};

common.parseSequence = (num) => {
    const valSeq = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9",
        "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m",
        "n", "o", "p", "q", "r", "s", "t", "u", "v", "w", "x", "y", "z",
        "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M",
        "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z"];

    const digits = [];
    const base = valSeq.length;
    let result = "";

    while (num > base - 1) {
        digits.push(num % base);
        num = Math.floor(num / base);
    }

    digits.push(num);

    for (let i = digits.length - 1; i >= 0; --i) {
        result = result + valSeq[digits[i]];
    }

    return result;
};

common.p = f => {
    return new Promise((res, rej) => {
        try {
            f(res, rej);
        }
        catch (e) {
            rej(e);
        }
    });
};

common.reviver = (key, value) => {
    if (value === null) {
        return value;
    }
    else if (value.toString().indexOf("__REGEXP ") === 0) {
        const m = value.split("__REGEXP ")[1].match(/\/(.*)\/(.*)?/);
        return new RegExp(m[1], m[2] || "");
    }
    else {
        return value;
    }
};

common.shuffleString = function(text) {
    var j, x, i;
    for (i = text.length; i; i--) {
        j = Math.floor(Math.random() * i);
        x = text[i - 1];
        text[i - 1] = text[j];
        text[j] = x;
    }

    return text.join("");
};

common.getRandomValue = function(charSet, length = 1) {
    const randomValues = crypto.webcrypto.getRandomValues(new Uint8Array(charSet.length));
    let randomValue = "";

    if (length > charSet.length) {
        length = charSet.length;
    }

    for (let i = 0; i < length; i++) {
        randomValue += charSet[randomValues[i] % charSet.length];
    }

    return randomValue;
};

common.generatePassword = function(length, no_special) {
    var text = [];
    var chars = "abcdefghijklmnopqrstuvwxyz";
    var upchars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    var numbers = "0123456789";
    var specials = '!@#$%^&*()_+{}:"<>?|[];\',./`~';
    var all = chars + upchars + numbers;
    if (!no_special) {
        all += specials;
    }

    //1 char
    text.push(this.getRandomValue(upchars));
    //1 number
    text.push(this.getRandomValue(numbers));
    //1 special char
    if (!no_special) {
        text.push(this.getRandomValue(specials));
        length--;
    }

    //5 any chars
    text.push(this.getRandomValue(all, Math.max(length - 2, 5)));

    //randomize order
    return this.shuffleString(text);
};

common.checkDatabaseConfigMatch = (apiConfig, frontendConfig) => {
    if (typeof apiConfig === typeof frontendConfig) {
        if (typeof apiConfig === "string") {
            // mongodb://mongodb0.example.com:27017/admin
            if (!apiConfig.includes("@") && !frontendConfig.includes("@")) {
                // mongodb0.example.com:27017
                if (apiConfig.includes('/') && frontendConfig.includes('/')) {
                    try {
                        let apiMongoHost = apiConfig.split("/")[2];
                        let frontendMongoHost = frontendConfig.split("/")[2];
                        let apiMongoDb,
                            frontendMongoDb;
                        if (apiConfig.includes('?')) {
                            apiMongoDb = apiConfig.split("/")[3].split('?')[0];
                        }
                        else {
                            apiMongoDb = apiConfig.split("/")[3];
                        }
                        if (frontendConfig.includes('?')) {
                            frontendMongoDb = frontendConfig.split("/")[3].split('?')[0];
                        }
                        else {
                            frontendMongoDb = frontendConfig.split("/")[3];
                        }
                        if (apiMongoHost === frontendMongoHost && apiMongoDb === frontendMongoDb) {
                            return true;
                        }
                        else {
                            return false;
                        }
                    }
                    catch {
                        return false;
                    }
                }
                else {
                    return false;
                }
            }
            //mongodb://myDBReader:D1fficultP%40ssw0rd@mongodb0.example.com:27017/admin
            else if (apiConfig.includes("@") && frontendConfig.includes("@")) {
                if (apiConfig.includes('/') && frontendConfig.includes('/')) {
                    try {
                        let apiMongoHost = apiConfig.split("@")[1].split("/")[0];
                        let apiMongoDb,
                            frontendMongoDb;
                        if (apiConfig.includes('?')) {
                            apiMongoDb = apiConfig.split("@")[1].split("/")[1].split('?')[0];
                        }
                        else {
                            apiMongoDb = apiConfig.split("@")[1].split("/")[1];
                        }
                        let frontendMongoHost = frontendConfig.split("@")[1].split("/")[0];
                        if (frontendConfig.includes('?')) {
                            frontendMongoDb = frontendConfig.split("@")[1].split("/")[1].split('?')[0];
                        }
                        else {
                            frontendMongoDb = frontendConfig.split("@")[1].split("/")[1];
                        }
                        if (apiMongoHost === frontendMongoHost && apiMongoDb === frontendMongoDb) {
                            return true;
                        }
                        else {
                            return false;
                        }
                    }
                    catch {
                        return false;
                    }
                }
                else {
                    return false;
                }
            }
            else {
                return false;
            }
        }
        else if (typeof apiConfig === "object") {
            /**
             * {
             *  mongodb: {
             *      host: 'localhost',
             *      
             *  }
             * }
             */
            if (Object.prototype.hasOwnProperty.call(apiConfig, 'host') && Object.prototype.hasOwnProperty.call(frontendConfig, 'host')) {
                if (apiConfig.host === frontendConfig.host && apiConfig.db === frontendConfig.db) {
                    return true;
                }
                else {
                    return false;
                }
            }
            /**
             * {
             *  mongodb: {
             *      replSetServers: [
             *          '192.168.3.1:27017',
             *          '192.168.3.2:27017
             *      ]
             *  }
             * }
             */
            else if (Object.prototype.hasOwnProperty.call(apiConfig, 'replSetServers') && Object.prototype.hasOwnProperty.call(frontendConfig, 'replSetServers')) {
                if (apiConfig.replSetServers.length === frontendConfig.replSetServers.length && apiConfig.db === frontendConfig.db) {
                    let isCorrect = true;
                    for (let i = 0; i < apiConfig.replSetServers.length; i++) {
                        if (apiConfig.replSetServers[i] !== frontendConfig.replSetServers[i]) {
                            isCorrect = false;
                        }
                    }
                    return isCorrect;
                }
                else {
                    return false;
                }
            }
            else {
                return false;
            }
        }
        else {
            return false;
        }
    }
    else {
        return false;
    }
};

/**
* Restrict a find() projection to plain field inclusion and exclusion.
*
* A projection value may only be 0, 1 or a boolean. Anything else is dropped:
*  - expressions and field path aliases, for example { leak: "$password" } or
*    { x: { $function: ... } }, would rename or compute fields that the caller is not
*    supposed to see. MongoDB 4.4 and later accept aggregation expressions in a find()
*    projection, so a rename defeats any redaction that works by field name, and
*    $function evaluates javascript in the database engine;
*  - other numbers such as 2 or NaN are not valid include/exclude values and can make the
*    query throw.
*
* Kept in common so every caller supplied projection goes through the same guard, whether
* it arrives at the DB Viewer or at an export.
* @param {object} projection - parsed projection object, mutated in place
* @returns {object} changes - keys are the projection fields that were dropped
*/
common.sanitizeProjection = function(projection) {
    var changes = {};
    if (!projection || typeof projection !== "object" || Array.isArray(projection)) {
        return changes;
    }
    for (var key in projection) {
        if (Object.prototype.hasOwnProperty.call(projection, key)) {
            var value = projection[key];
            if (value !== 0 && value !== 1 && value !== true && value !== false) {
                changes[key] = true;
                delete projection[key];
            }
        }
    }
    return changes;
};

common.sanitizeFilename = (filename, replacement = "") => {
    return (filename + "")
        .replace(/[\x00-\x1f\x80-\x9f]+/g, replacement)
        .replace(/[\/\?<>\\:\*\|"]/g, replacement)
        .replace(/^\.{1,2}$/, replacement)
        .replace(/^\.+/, replacement);
};

/**
 * Resolve an input path under a base directory and reject path traversal.
 * @param {string} basePath - base directory for allowed paths
 * @param {string} inputPath - user-supplied path segment or relative path
 * @returns {string|null} contained absolute path or null
 */
common.resolvePathInBase = (basePath, inputPath) => {
    basePath = path.resolve(basePath + "");
    inputPath = (inputPath + "").replace(/\\/g, "/");
    while (inputPath.indexOf("/") === 0) {
        inputPath = inputPath.substring(1);
    }
    let resolvedPath = path.resolve(basePath, inputPath);
    if (resolvedPath === basePath || resolvedPath.indexOf(basePath + path.sep) === 0) {
        return resolvedPath;
    }
    return null;
};

common.sanitizeHTML = (html, extendedWhitelist) => {
    const whiteList = {
        a: ["target", "title"],
        abbr: ["title"],
        address: [],
        area: ["shape", "coords", "href", "alt"],
        article: [],
        aside: [],
        audio: [
            "autoplay",
            "controls",
            "crossorigin",
            "loop",
            "muted",
            "preload",
            "src",
        ],
        b: [],
        bdi: ["dir"],
        bdo: ["dir"],
        big: [],
        blockquote: ["cite"],
        br: [],
        caption: [],
        center: [],
        cite: [],
        code: [],
        col: ["align", "valign", "span", "width"],
        colgroup: ["align", "valign", "span", "width"],
        dd: [],
        del: ["datetime"],
        details: ["open"],
        div: [],
        dl: [],
        dt: [],
        em: [],
        figcaption: [],
        figure: [],
        font: ["color", "size", "face"],
        footer: [],
        h1: [],
        h2: [],
        h3: [],
        h4: [],
        h5: [],
        h6: [],
        header: [],
        hr: [],
        i: [],
        img: ["src", "alt", "title", "width", "height"],
        ins: ["datetime"],
        li: [],
        mark: [],
        nav: [],
        ol: [],
        p: [],
        pre: [],
        s: [],
        section: [],
        small: [],
        span: [],
        sub: [],
        summary: [],
        sup: [],
        strong: [],
        strike: [],
        table: ["width", "border", "align", "valign"],
        tbody: ["align", "valign"],
        td: ["width", "rowspan", "colspan", "align", "valign"],
        tfoot: ["align", "valign"],
        th: ["width", "rowspan", "colspan", "align", "valign"],
        thead: ["align", "valign"],
        tr: ["rowspan", "align", "valign"],
        tt: [],
        u: [],
        ul: [],
        video: [
            "autoplay",
            "controls",
            "crossorigin",
            "loop",
            "muted",
            "playsinline",
            "poster",
            "preload",
            "src",
            "height",
            "width",
        ],
    };

    //Whitelisted attributes apply to every tag
    const whitelistedAttributes = ["style"];

    if (extendedWhitelist && typeof extendedWhitelist === "object") {
        for (let tag in extendedWhitelist) {
            if (whiteList[tag]) {
                whiteList[tag] = whiteList[tag].concat(extendedWhitelist[tag]);
            }
            else {
                whiteList[tag] = extendedWhitelist[tag];
            }
        }
    }

    for (var attribute in whitelistedAttributes) {
        for (let tag in whiteList) {
            if (whiteList[tag].indexOf(whitelistedAttributes[attribute]) === -1) {
                whiteList[tag].push(whitelistedAttributes[attribute]);
            }
        }
    }

    return html.replace(/<\/?([^>]+)>/gi, (tag) => {
        const tagName = tag.match(/<\/?([^\s>/]*)/)[1];

        if (!Object.getOwnPropertyDescriptor(whiteList, tagName)) {
            return "";
        }

        const attributesRegex = /\b(\w+)\s*=\s*("[^"]*"|'[^']*'|[^>\s'"]+(?=\s*\/?>|\s*>))/g;
        var doubleQuote = '"',
            singleQuote = "'";
        let matches;
        let filteredAttributes = [];
        let allowedAttributes = Object.getOwnPropertyDescriptor(whiteList, tagName).value;
        let tagHasAttributes = false;
        while ((matches = attributesRegex.exec(tag)) !== null) {
            tagHasAttributes = true;
            let fullAttribute = matches[0];
            let attributeName = matches[1];
            let attributeValue = matches[2];
            if (allowedAttributes.indexOf(attributeName) > -1) {
                var attributeValueStart = fullAttribute.indexOf(attributeValue);
                if (attributeValueStart >= 1) {
                    var attributeWithQuote = fullAttribute.substring(attributeValueStart - 1);
                    if (attributeWithQuote.indexOf(doubleQuote) === 0) {
                        filteredAttributes.push(`${attributeName}=${doubleQuote}${attributeValue}${doubleQuote}`);
                    }
                    else if ((attributeWithQuote.indexOf(singleQuote) === 0)) {
                        filteredAttributes.push(`${attributeName}=${singleQuote}${attributeValue}${singleQuote}`);
                    }
                    else { //no quote
                        filteredAttributes.push(`${attributeName}=${attributeValue}`);
                    }
                }
            }
        }
        if (!tagHasAttributes) { //closing tag or tag without any attributes
            return tag;
        }
        if (filteredAttributes.length <= 0) { //tag had attributes but none of them on whilelist
            return `<${tagName}>`;
        }

        return `<${tagName} ${filteredAttributes.join(" ")}>`;

    });

};

/**
 * Whether an $addToSet / $push value is the {$each: [...]} modifier rather than a single value
 * @param {*} value - value of the field in the update
 * @returns {boolean} true for an object whose $each is an array
 */
function isEachModifier(value) {
    return !!value && typeof value === 'object' && Array.isArray(value.$each);
}

/**
* Own enumerable keys of a source object that may be used as a field name on a merge
* target. for...in also yields inherited keys, and a key naming an Object.prototype
* member resolves to the target's prototype instead of an own slot when the target is
* indexed with it, so both are removed here once rather than at each operator loop.
* @param {object} source - object whose keys are about to be walked
* @returns {string[]} keys that are safe to write through
**/
function mergeableKeys(source) {
    if (!source || typeof source !== "object") {
        return [];
    }
    return Object.keys(source).filter(function(key) {
        return !common.isForbiddenFieldName(key);
    });
}

common.mergeQuery = function(ob1, ob2) {
    if (ob2) {
        for (let key of mergeableKeys(ob2)) {
            if (!ob1[key]) {
                ob1[key] = ob2[key];
            }
            else if (key === "$set" || key === "$setOnInsert" || key === "$unset") {
                for (let val of mergeableKeys(ob2[key])) {
                    ob1[key][val] = ob2[key][val];
                }
            }
            else if (key === "$addToSet") {
                for (let val of mergeableKeys(ob2[key])) {
                    if (typeof ob1[key][val] === 'undefined') {
                        // a field only the later update sets; wrapping undefined would store null
                        ob1[key][val] = {'$each': []};
                    }
                    else if (!isEachModifier(ob1[key][val])) {
                        // a single value, including null or an object value: wrap it
                        ob1[key][val] = {'$each': [ob1[key][val]]};
                    }

                    if (isEachModifier(ob2[key][val])) {
                        for (let p = 0; p < ob2[key][val].$each.length; p++) {
                            if (ob1[key][val].$each.indexOf(ob2[key][val].$each[p]) === -1) {
                                ob1[key][val].$each.push(ob2[key][val].$each[p]);
                            }
                        }
                    }
                    else {
                        if (ob1[key][val].$each.indexOf(ob2[key][val]) === -1) {
                            ob1[key][val].$each.push(ob2[key][val]);
                        }
                    }
                }

            }
            else if (key === "$push") {
                for (let val of mergeableKeys(ob2[key])) {
                    if (typeof ob1[key][val] === 'undefined') {
                        ob1[key][val] = {'$each': []};
                    }
                    else if (!isEachModifier(ob1[key][val])) {
                        ob1[key][val] = {'$each': [ob1[key][val]]};
                    }

                    if (isEachModifier(ob2[key][val])) {
                        for (let p = 0; p < ob2[key][val].$each.length; p++) {
                            ob1[key][val].$each.push(ob2[key][val].$each[p]);
                        }
                        //copy other push modifiers
                        for (let modifier of mergeableKeys(ob2[key][val])) {
                            if (modifier !== "$each") {
                                ob1[key][val][modifier] = ob2[key][val][modifier];
                            }
                        }
                    }
                    else {
                        ob1[key][val].$each.push(ob2[key][val]);
                    }
                }
            }
            else if (key === "$inc") {
                for (let val of mergeableKeys(ob2[key])) {
                    ob1[key][val] = ob1[key][val] || 0;
                    ob1[key][val] += ob2[key][val];
                }
            }
            else if (key === "$mul") {
                for (let val of mergeableKeys(ob2[key])) {
                    ob1[key][val] = ob1[key][val] || 0;
                    ob1[key][val] *= ob2[key][val];
                }
            }
            else if (key === "$min") {
                for (let val of mergeableKeys(ob2[key])) {
                    ob1[key][val] = ob1[key][val] || ob2[key][val];
                    ob1[key][val] = Math.min(ob1[key][val], ob2[key][val]);
                }
            }
            else if (key === "$max") {
                for (let val of mergeableKeys(ob2[key])) {
                    ob1[key][val] = ob1[key][val] || ob2[key][val];
                    ob1[key][val] = Math.max(ob1[key][val], ob2[key][val]);
                }
            }
        }
        //try to fix colliding fields
        if (ob1 && ob1.$set && ob1.$set.data && ob1.$inc) {
            for (let key in ob1.$inc) {
                if (key.startsWith("data.")) {
                    ob1.$set.data[key.replace("data.", "")] = ob1.$inc[key];
                    delete ob1.$inc[key];
                }
            }
        }
        if (ob1 && ob1.$set && ob1.$unset) {
            for (let key in ob1.$unset) {
                if (key.startsWith("engagement.")) {
                    if (ob1.$set[key + ".sd"]) {
                        delete ob1.$set[key + ".sd"];
                    }
                    if (ob1.$set[key + ".sc"]) {
                        delete ob1.$set[key + ".sc"];
                    }
                    if (ob1.$inc[key + ".sd"]) {
                        delete ob1.$inc[key + ".sd"];
                    }
                    if (ob1.$inc[key + ".sc"]) {
                        delete ob1.$inc[key + ".sc"];
                    }
                }
            }
        }
    }

    return ob1;
};

common.dbext = {
    ObjectID: function(id) {
        try {
            return new mongodb.ObjectId(id);
        }
        catch {
            return id;
        }
    },

    ObjectId: mongodb.ObjectId,

    /**
     * Check if passed value is an ObjectId
     * 
     * @param {any} id value
     * @returns {boolean} true if id is instance of ObjectId
     */
    isoid: function(id) {
        return id && (id instanceof mongodb.ObjectId);
    },

    /**
     * Decode string to ObjectId if needed
     * 
     * @param {string|ObjectId|null|undefined} id string or object id, empty string is invalid input
     * @returns {ObjectId} id
     */
    oid: function(id) {
        return !id ? id : id instanceof mongodb.ObjectId ? id : new mongodb.ObjectId(id);
    },

    /**
     * Create ObjectId with given timestamp. Uses current ObjectId random/server parts, meaning the 
     * object id returned still has same uniquness guarantees as random ones.
     * 
     * @param {Date|number} date Date object or timestamp in seconds, current date by default
     * @returns {ObjectId} with given timestamp
     */
    oidWithDate: function(date = new Date()) {
        let seconds = (typeof date === 'number' ? (date > 9999999999 ? Math.floor(date / 1000) : date) : Math.floor(date.getTime() / 1000)).toString(16),
            server = new mongodb.ObjectId().toString().substr(8);
        return new mongodb.ObjectId(seconds + server);
    },

    /**
     * Create blank ObjectId with given timestamp. Everything except for date part is zeroed.
     * For use in queries like {_id: {$gt: oidBlankWithDate()}}
     * 
     * @param {Date|number} date Date object or timestamp in seconds, current date by default
     * @returns {ObjectId} with given timestamp and zeroes in the rest of the bytes
     */
    oidBlankWithDate: function(date = new Date()) {
        let seconds = (typeof date === 'number' ? (date > 9999999999 ? Math.floor(date / 1000) : date) : Math.floor(date.getTime() / 1000)).toString(16);
        return new mongodb.ObjectId(seconds + '0000000000000000');
    },
};

/**
 * DataTable is a helper class for data tables in the UI which have bServerSide: true. It provides 
 * abstraction for server side pagination, searching and column based sorting. The class relies 
 * on MongoDB's aggregation for all operations. This doesn't include making db calls though. Since 
 * there can be many different execution scenarios, db left to the users of the class. 
 * 
 * There are two main methods of the class:
 * 
 * 1) getAggregationPipeline: Creates a pipeline which can be executed by MongoDB. The pipeline 
 * can be customized, please see its description. 
 *  
 * 2) getProcessedResult: Processes the aggregation result. Returns an object, which is ready to be 
 * served as a response directly.
 */
class DataTable {

    /**
     * Constructor
     * @param {object} queryString This object should contain the datatable arguments like iDisplayStart,
     * iDisplayEnd, etc. These are added to request by DataTables automatically. If you have a different 
     * use-case, please make sure that the object has necessary fields.
     * @param {('full'|'rows')} queryString.outputFormat The default output of getProcessedResult is a 
     * DataTable compatible object ("full"). However, some consumers of the API may require simple, array-like 
     * results too ("rows"). In order to allow consumers to specify expected output, the field can be used.
     * @param {object} options Wraps options
     * @param {Array<string>} options.columnOrder If there are sortable columns in the table, then you need to 
     * specify a column list in order to make it work (e.g. ["name", "status"]). 
     * @param {object} options.defaultSorting When there is no sorting provided in query string, sorting 
     * falls back to this object, if you provide any (e.g. {"name": "asc"}). 
     * @param {Array<string>} options.searchableFields Specify searchable fields of a record/item (e.g. ["name", "description"]). 
     * @param {('regex'|'hard')} options.searchStrategy Specify searching method. If "regex", then a regex
     * search is performed on searchableFields. Other values will be considered as hard match.
     * @param {object} options.outputProjection Adds a $project stage to the output rows using the object passed. 
     * @param {('full'|'rows')} options.defaultOutputFormat This is the default value for queryString.outputFormat. 
     * @param {string} options.uniqueKey A generic-purpose unique key for records. Default is _id, as it 
     * is the default identifier of MongoDB docs. Please make sure that this key is in the output of initial pipeline.
     * @param {boolean} options.disableUniqueSorting When sorting is done, the uniqueKey is automatically
     * injected to the sorting expression, in order to mitigate possible duplicate records in pages. This is
     * a protection for cases when the sorting is done based on non-unique fields. Injection is enabled by default.
     * If you want to disable this feature, pass true.
     */
    constructor(queryString, {
        columnOrder = [],
        defaultSorting = null,
        searchableFields = [],
        searchStrategy = "regex",
        outputProjection = null,
        defaultOutputFormat = "full",
        uniqueKey = "_id",
        disableUniqueSorting = false
    } = {}) {
        this.queryString = queryString;
        this.skip = null;
        this.limit = null;
        this.searchTerm = null;
        this.sorting = null;
        this.echo = "0";
        //
        this.columnOrder = columnOrder;
        this.defaultSorting = defaultSorting;
        this.searchableFields = searchableFields;
        this.searchStrategy = searchStrategy;
        this.outputProjection = outputProjection;
        this.defaultOutputFormat = defaultOutputFormat;
        this.uniqueKey = uniqueKey;
        this.disableUniqueSorting = disableUniqueSorting;
        //
        if (this.columnOrder && this.columnOrder.length > 0) {
            if (this.queryString.iSortCol_0 && this.queryString.sSortDir_0) {
                var sortField = this.columnOrder[parseInt(this.queryString.iSortCol_0, 10)];
                if (sortField) {
                    this.sorting = {[sortField]: this.queryString.sSortDir_0};
                }
            }
        }

        if (!this.sorting && this.defaultSorting) {
            this.sorting = this.defaultSorting;
        }

        if (this.sorting) {
            var _tempSorting = {};
            for (var sortKey in this.sorting) {
                if (this.sorting[sortKey] === "asc") {
                    _tempSorting[sortKey] = 1;
                }
                else {
                    _tempSorting[sortKey] = -1;
                }
            }
            if (this.disableUniqueSorting !== true && !_tempSorting[this.uniqueKey]) {
                _tempSorting[this.uniqueKey] = 1;
            }
            this.sorting = _tempSorting;
        }

        if (this.queryString.iDisplayStart) {
            this.skip = parseInt(this.queryString.iDisplayStart, 10);
        }

        if (this.queryString.iDisplayLength) {
            this.limit = parseInt(this.queryString.iDisplayLength, 10);
        }

        if (this.queryString.sSearch && this.queryString.sSearch !== "") {
            this.searchTerm = this.queryString.sSearch;
        }

        if (this.queryString.sEcho) {
            this.echo = this.queryString.sEcho;
        }
    }

    /**
     * Returns the search field for. Only for internal use.
     * @returns {object|string} Regex object or search term itself
     */
    _getSearchField() {
        if (this.searchStrategy === "regex") {
            const term = String(this.searchTerm);
            const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            return ({$regex: escaped, $options: 'i'});
        }
        return this.searchTerm;
    }

    /**
     * Creates an aggregation pipeline based on the query string and additional stages/facets
     * if provided any. Data flow between stages are not checked, so please do check manually.
     * 
     * @param {object} options Wraps options
     * @param {Array<object>} options.initialPipeline If you need to select a subset, to add new fields or 
     * anything else involving aggregation stages, you can pass an array of stages using options.initialPipeline.
     * Initial pipeline is basically used for counting the total number of documents without pagination and search.
     * 
     * # of output rows = total number of docs.
     * 
     * @param {Array<object>} options.filteredPipeline Filtered pipeline will contain the remaining rows tested against a 
     * search query (if any). That is, this pipeline will get only the filtered docs as its input. If there is no 
     * query, then this will be another stage after initialPipeline. Paging and sorting are added after filteredPipeline.
     * 
     * # of output rows = filtered number of docs.
     * 
     * @param {object} options.customFacets You can add facets to your results using option.customFacets. 
     * Custom facets will use initial pipeline's output as its input. If the documents you're 
     * looking for are included by initial pipeline's output, you can use this to avoid extra db calls.
     * You can obtain outputs of your custom facets via getProcessedResult. Please note that custom facets will only be 
     * available when the output format is "full".
     * 
     * @returns {object} Pipeline object
     */
    getAggregationPipeline({
        initialPipeline = [],
        filteredPipeline = [],
        customFacets = {}
    } = {}) {
        var pipeline = [...initialPipeline]; // Initial pipeline (beforeMatch)
        var $facetPagedData = [];
        var $facetFilteredTotal = [];

        if (this.searchTerm !== null && this.searchableFields && this.searchableFields.length > 0) {
            var matcher = null;
            if (this.searchableFields.length === 1) {
                matcher = { [this.searchableFields[0]]: this._getSearchField() };
            }
            else {
                var searchOr = [];
                this.searchableFields.forEach((field) => {
                    searchOr.push({ [field]: this._getSearchField() });
                });
                matcher = { $or: searchOr};
            }
            $facetPagedData.push({$match: matcher});
            $facetFilteredTotal.push({$match: matcher});
        }
        $facetPagedData.push(...filteredPipeline);
        $facetFilteredTotal.push(...filteredPipeline); // TODO: optimize (no need to do pipeline operations unless there is match) 
        $facetFilteredTotal.push({$group: {"_id": null, "value": {$sum: 1}}});
        if (this.sorting !== null) {
            $facetPagedData.push({$sort: this.sorting});
        }
        if (this.skip !== null) {
            $facetPagedData.push({$skip: this.skip});
        }
        if (this.limit !== null && this.limit > 0) {
            $facetPagedData.push({$limit: this.limit});
        }
        if (this.outputProjection !== null) {
            $facetPagedData.push({$project: this.outputProjection});
        }
        pipeline.push({
            $facet:
                {
                    ...customFacets,
                    fullTotal: [{$group: {"_id": null, "value": {$sum: 1}}}],
                    filteredTotal: $facetFilteredTotal,
                    pagedData: $facetPagedData,
                }
        });
        return pipeline;
    }

    /**
     * Processes the aggregation result and returns a ready-to-use response.
     * @param {object} queryResult Aggregation result returned by the MongoDB.
     * @param {Function} processFn A callback function that has a single argument 'rows'.
     * As the name implies, it is an array of returned rows. The function can be used as
     * a final stage to do modifications to fetched items before completing the response. 
     * @returns {object|Array<string>} Returns the final response
     */
    getProcessedResult(queryResult, processFn) {
        var fullTotal = 0,
            filteredTotal = 0,
            pagedData = [];

        var customFacetResults = {};

        if (queryResult && queryResult[0]) {
            var facets = queryResult[0];
            if (facets.fullTotal && facets.fullTotal[0] && facets.fullTotal[0].value) {
                fullTotal = facets.fullTotal[0].value;
            }
            if (facets.filteredTotal && facets.filteredTotal[0] && facets.filteredTotal[0].value) {
                filteredTotal = facets.filteredTotal[0].value;
            }
            if (facets.pagedData) {
                pagedData = facets.pagedData;
            }

            for (var key in facets) {
                if (["fullTotal", "filteredTotal", "pagedData"].includes(key)) {
                    continue;
                }
                customFacetResults[key] = facets[key];
            }

        }
        if (processFn) {
            var processed = processFn(pagedData);
            if (processed) {
                pagedData = processed;
            }
        }

        var outputFormat = this.queryString.outputFormat || this.defaultOutputFormat;

        if (outputFormat === "full") {
            var outputObject = {
                sEcho: this.echo,
                iTotalRecords: fullTotal,
                iTotalDisplayRecords: filteredTotal,
                aaData: pagedData
            };
            return {...outputObject, ...customFacetResults};
        }
        else {
            return pagedData;
        }
    }
}

common.DataTable = DataTable;

common.licenseAssign = function(req, check) {
    if (check && check.error) {
        req.licenseError = check.error;
        if (req.session) {
            req.session.licenseError = req.licenseError;
        }
    }
    else {
        delete req.licenseError;
        delete req.session.licenseError;
    }
    if (check && check.notify && check.notify.length) {
        req.licenseNotification = JSON.stringify(check.notify);
        if (req.session) {
            req.session.licenseNotification = req.licenseNotification;
        }
    }
    else {
        delete req.licenseNotification;
        delete req.session.licenseNotification;
    }
};

common.formatNumber = function(x) {
    x = parseFloat(parseFloat(x).toFixed(2));
    var parts = x.toString().split(".");
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return parts.join(".");
};

common.formatSecond = function(number) {
    if (number === 0) {
        return '0';
    }

    const days = Math.floor(number / (24 * 60 * 60));
    const hours = Math.floor((number % (24 * 60 * 60)) / (60 * 60));
    const minutes = Math.floor((number % (60 * 60)) / 60);
    const seconds = Math.floor((number % 60)); //floor to discard decimals;

    let formattedDuration = '';

    if (days > 0) {
        formattedDuration += `${days}d `;
    }

    if (hours > 0) {
        formattedDuration += `${hours}h `;
    }

    if (minutes > 0) {
        formattedDuration += `${minutes}m `;
    }

    if (seconds > 0) {
        formattedDuration += `${seconds}s`;
    }

    return formattedDuration.trim();
};

common.trimWhitespaceStartEnd = function(value) {
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value);
        }
        catch {
            value = value.trim();
        }
    }
    if (typeof value === 'string') {
        value = value.replace(/^[\s\uFEFF\xA0]+|[\s\uFEFF\xA0]+$/g, '');
    }
    else if (Array.isArray(value)) {
        value = value.map(common.trimWhitespaceStartEnd);
    }
    else if (typeof value === 'object' && value !== null) {
        const trimmedObj = {};
        for (let key in value) {
            trimmedObj[key] = common.trimWhitespaceStartEnd(value[key]);
        }
        return trimmedObj;
    }
    return value;
};

/** @type {import('../../types/common').Common} */
module.exports = common;
