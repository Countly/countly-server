require("should");
var fs = require("fs");
var os = require("os");
var path = require("path");
var http = require("http");
var jimp = require("jimp");
var pdf = require("../../api/utils/pdf.js");
var render = require("../../api/utils/render.js");
var countlyFs = require("../../api/utils/countlyFs.js");

// pdf.js (email and downloaded reports) and render.js (dashboard and /o/render
// screenshots) drive a real headless Chrome through puppeteer. The other render
// tests only exercise the url and origin checks, so nothing ran the browser
// itself, and a puppeteer major (26 changed click, keyboard and target handling
// and rolled Chrome) could break both features with every test still green.
//
// These run each one end to end against a local page, with the same launch
// arguments the callers use, and check what comes out: a PDF file, a PNG of the
// requested element, and no request to an origin the renderer must refuse.

var GREEN_PNG;

/**
 * Start a local http server that records the paths it is asked for
 * @param {Function} handler - (req, res) for the paths the test serves
 * @returns {Promise<object>} {origin, hits, close}
 */
function serve(handler) {
    return new Promise(function(resolve) {
        var hits = [];
        var server = http.createServer(function(req, res) {
            hits.push(req.url);
            handler(req, res);
        });
        server.listen(0, "127.0.0.1", function() {
            resolve({
                origin: "http://127.0.0.1:" + server.address().port,
                hits: hits,
                close: function() {
                    server.closeAllConnections();
                    return new Promise(function(done) {
                        server.close(done);
                    });
                }
            });
        });
    });
}

/**
 * Answer with a body of the given type
 * @param {object} res - http response
 * @param {string} type - content type
 * @param {string|Buffer} body - response body
 */
function send(res, type, body) {
    res.writeHead(200, {"Content-Type": type});
    res.end(body);
}

/**
 * Everything the other origin was asked for, ignoring the favicon Chrome may probe on its own
 * @param {object} server - from serve()
 * @returns {Array} requested paths
 */
function requested(server) {
    return server.hits.filter(function(url) {
        return url !== "/favicon.ico";
    });
}

describe("headless chrome rendering", function() {
    this.timeout(90000);

    var allowed;
    var refused;
    var tmpDir;

    before(async function() {
        GREEN_PNG = await new jimp.Jimp({width: 20, height: 20, color: 0x00ff00ff}).getBuffer(jimp.JimpMime.png);
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cly-headless-render-"));
        // an origin the rendered page tries to reach and must not
        refused = await serve(function(req, res) {
            send(res, "image/png", GREEN_PNG);
        });
    });

    after(async function() {
        if (allowed) {
            await allowed.close();
        }
        await refused.close();
        fs.rmSync(tmpDir, {recursive: true, force: true});
    });

    describe("pdf.renderPDF", function() {
        it("writes a PDF, loading images from the allowed origin and nothing else", async function() {
            var server = await serve(function(req, res) {
                send(res, "image/png", GREEN_PNG);
            });
            try {
                var file = path.join(tmpDir, "report.pdf");
                var html = "<html><body><h1>Countly report</h1>" +
                    "<img src='" + server.origin + "/logo.png'>" +
                    "<img src='" + refused.origin + "/leak.png'>" +
                    "</body></html>";
                var hitsBefore = requested(refused).length;

                var result = await new Promise(function(resolve, reject) {
                    // the arguments plugins/reports passes
                    pdf.renderPDF(html, resolve, {path: file, width: "1028px", height: "1000px"}, {
                        headless: true,
                        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-web-security"]
                    }, true, [server.origin]).then(function() {
                        // renderPDF logs failures instead of rejecting, so a render that
                        // never called back ends here
                        reject(new Error("renderPDF finished without producing a PDF"));
                    }, reject);
                });

                Buffer.from(result).subarray(0, 5).toString().should.equal("%PDF-");
                fs.readFileSync(file).subarray(0, 5).toString().should.equal("%PDF-");
                server.hits.should.containEql("/logo.png");
                requested(refused).length.should.equal(hitsBefore, "the renderer fetched from a refused origin");
            }
            finally {
                await server.close();
            }
        });
    });

    describe("render.renderView", function() {
        var saveData = countlyFs.saveData;
        var saved = [];

        before(function() {
            countlyFs.saveData = function(category, dest, data, options, callback) {
                saved.push({category: category, dest: dest, data: data, options: options});
                callback(null);
            };
        });

        after(function() {
            countlyFs.saveData = saveData;
        });

        it("logs in with the token, opens the view and screenshots the requested element", async function() {
            // A stand-in dashboard: the login page shows the <countly> element
            // renderView waits for, and the view loads its data from /o/dashboards
            // after a moment, as the real one does, and asks for an image from an
            // origin the renderer must refuse.
            var stubJquery = "<script>window.$ = function() { return {" +
                "addClass: function() {}," +
                "trigger: function() { fetch('/logout'); }" +
                "}; };</script>";
            allowed = await serve(function(req, res) {
                if (req.url.indexOf("/login/token/tok123") === 0) {
                    return send(res, "text/html", "<html><body><countly></countly>" + stubJquery + "</body></html>");
                }
                if (req.url === "/dashboard") {
                    return send(res, "text/html", "<html><body style='margin:0'>" + stubJquery +
                        "<div id='content' style='width:300px;height:120px;margin:40px;background:#00ff00'></div>" +
                        "<img src='" + refused.origin + "/leak.png'>" +
                        "<script>setTimeout(function() { fetch('/o/dashboards?load=1'); }, 300);</script>" +
                        "</body></html>");
                }
                if (req.url.indexOf("/o/dashboards") === 0) {
                    return send(res, "application/json", "{}");
                }
                if (req.url === "/logout") {
                    return send(res, "text/plain", "ok");
                }
                res.writeHead(404);
                res.end();
            });
            var hitsBefore = requested(refused).length;
            var savePath = path.join(tmpDir, "screenshot.png");

            // the options the dashboards email report uses
            var result = await new Promise(function(resolve, reject) {
                render.renderView({
                    host: allowed.origin,
                    token: "tok123",
                    view: "/dashboard#/app/custom",
                    id: "#content",
                    savePath: savePath,
                    source: "dashboards/screenshot.png",
                    dimensions: {width: 800, padding: 100},
                    timeout: 30000,
                    cbFn: function() {
                        /* global window */
                        window.$("html").addClass("email-screen");
                        window.setTimeout(function() {
                            window.fetch("/o/dashboards?refresh=1");
                        }, 300);
                    },
                    waitForRegex: /o\/dashboards?/i,
                    waitForRegexAfterCbfn: true
                }, function(err, data) {
                    if (err) {
                        return reject(err);
                    }
                    resolve(data);
                });
            });

            allowed.hits[0].should.equal("/login/token/tok123?ssr=true");
            allowed.hits.should.containEql("/dashboard");
            allowed.hits.should.containEql("/o/dashboards?load=1");
            allowed.hits.should.containEql("/o/dashboards?refresh=1");
            allowed.hits.should.containEql("/logout");
            requested(refused).length.should.equal(hitsBefore, "the renderer fetched from a refused origin");

            // the element alone, at the default scale of 2
            result.path.should.equal(savePath);
            var image = await jimp.Jimp.read(Buffer.from(result.image));
            image.mime.should.equal("image/png");
            image.bitmap.width.should.equal(600);
            image.bitmap.height.should.equal(240);
            [[0, 0], [599, 0], [300, 120], [0, 239], [599, 239]].forEach(function(p) {
                jimp.intToRGBA(image.getPixelColor(p[0], p[1])).should.eql({r: 0, g: 255, b: 0, a: 255}, "pixel " + p);
            });

            saved.should.have.length(1);
            saved[0].category.should.equal("screenshots");
            saved[0].dest.should.equal(savePath);
            saved[0].options.should.eql({writeMode: "overwrite", id: "dashboards/screenshot.png"});
        });
    });
});
