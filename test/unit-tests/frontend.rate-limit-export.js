require("should");
var fs = require("fs");
var path = require("path");
var expressRateLimit = require("express-rate-limit");

// express-rate-limit 8.7.6 deprecated its default export: calling it emits a
// DeprecationWarning (WRN_ERL_DEPRECATED_DEFAULT_EXPORT), and the next major
// removes it. The dashboard rate limiter in frontend/express/app.js uses the
// named rateLimit export, which works on every 8.x release.

describe("express-rate-limit export used by the dashboard", function() {
    it("app.js takes the named rateLimit export, not the module itself", function() {
        var src = fs.readFileSync(path.join(__dirname, "../../frontend/express/app.js"), "utf8");
        src.should.match(/\{ rateLimit \} = require\("express-rate-limit"\)/);
        src.should.not.match(/rateLimit = require\("express-rate-limit"\)/);
    });

    it("the named export builds middleware without a deprecation warning", function() {
        var warnings = [];
        var onWarning = function(warning) {
            warnings.push(warning);
        };
        process.on("warning", onWarning);
        var limiter = expressRateLimit.rateLimit({windowMs: 1000, limit: 5, headers: false});
        limiter.should.be.a.Function();
        limiter.resetKey.should.be.a.Function();
        return new Promise(function(resolve) {
            // process 'warning' events are emitted on the next tick
            setImmediate(function() {
                process.removeListener("warning", onWarning);
                warnings.filter(function(w) {
                    return w.code === "WRN_ERL_DEPRECATED_DEFAULT_EXPORT";
                }).should.eql([]);
                resolve();
            });
        });
    });
});
