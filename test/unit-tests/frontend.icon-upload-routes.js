require("should");
var fs = require("fs");
var path = require("path");
var jimp = require("jimp");
// the lifted routes clean the image id with common.sanitizeFilename
var realCommon = require("../../api/utils/common.js");

// The dashboard's /apps/icon and /member/icon routes resize the uploaded image
// with jimp and store it through countlyFs. app.js builds an express app on
// require, so the routes are lifted out of the real source and run here with
// stubbed storage and database, and the real jimp.
//
// Upload temp files are made in the frontend upload directory, because
// /member/icon only ever removes files from there.

var APP = path.join(__dirname, "../../frontend/express/app.js");
var FRONTEND_DIR = path.join(__dirname, "../../frontend/express");
var UPLOAD_DIR = path.join(FRONTEND_DIR, "uploads");
var lines = fs.readFileSync(APP, "utf8").split("\n");

var APP_ID = "5f0c1e2d3b4a596877665544";
var MEMBER_ID = "5f0c1e2d3b4a596877665533";
var GREEN = 0x00ff00ff;

/**
 * Lift a block out of app.js: the line beginning with startPrefix, through the first
 * following line that is exactly endLine
 * @param {string} startPrefix - how the block's first line begins
 * @param {string} endLine - the line that terminates it, matched whole
 * @returns {string} the source of the block
 */
function lift(startPrefix, endLine) {
    var start = lines.findIndex(function(l) {
        return l.indexOf(startPrefix) === 0;
    });
    if (start < 0) {
        throw new Error("not found in app.js: " + startPrefix);
    }
    for (var j = start; j < lines.length; j++) {
        if (lines[j] === endLine) {
            return lines.slice(start, j + 1).join("\n");
        }
    }
    throw new Error("terminator not found for: " + startPrefix);
}

var APPS_ICON = lift("    app.post(countlyConfig.path + '/apps/icon', function(req, res, next) {", "    });");
var REMOVE_UPLOAD = lift("    function removeUploadFile(filePath) {", "    }");
var MEMBER_ICON = lift("    app.post(countlyConfig.path + '/member/icon', async function(req, res, next) {", "    });");

var uploads = [];

/**
 * Put an upload into the frontend upload directory, as formidable would
 * @param {Buffer} buffer - file content
 * @param {string} ext - file extension
 * @returns {string} the temp file path
 */
function upload(buffer, ext) {
    if (!fs.existsSync(UPLOAD_DIR)) {
        fs.mkdirSync(UPLOAD_DIR, {recursive: true});
    }
    var file = path.join(UPLOAD_DIR, "cly-icon-route-test-" + process.pid + "-" + uploads.length + "." + ext);
    fs.writeFileSync(file, buffer);
    uploads.push(file);
    return file;
}

/**
 * An image as an upload buffer
 * @param {number} width - image width
 * @param {number} height - image height
 * @param {string} mime - output type
 * @returns {Promise<Buffer>} the encoded image
 */
function image(width, height, mime) {
    return new jimp.Jimp({width: width, height: height, color: GREEN}).getBuffer(mime);
}

/**
 * Post to a lifted route and wait for its answer
 * @param {string} source - the lifted route
 * @param {object} req - request: body, files, session
 * @param {object} member - the member params resolve to
 * @returns {Promise<object>} what the route stored, updated and answered
 */
function post(source, req, member) {
    return new Promise(function(resolve, reject) {
        var outcome = {saved: [], updates: [], status: 200, sent: undefined};
        var done = function() {
            //let the route remove its temp file before looking
            setTimeout(function() {
                resolve(outcome);
            }, 50);
        };
        // names the lifted source refers to
        var countlyConfig = {path: ""};
        var common = realCommon;
        var __dirname = FRONTEND_DIR;
        var plugins = {
            callMethod: function() {}
        };
        var paramsGenerator = function() {
            return {member: member, qstring: {}};
        };
        var validateCreate = function(params, feature, callback) {
            Promise.resolve(callback()).catch(reject);
        };
        var countlyFs = {
            saveData: function(category, dest, data, options, callback) {
                outcome.saved.push({category: category, dest: dest, data: data, options: options});
                callback(null);
            }
        };
        var countlyDb = {
            ObjectID: function(id) {
                return "oid:" + id;
            },
            collection: function(name) {
                return {
                    updateOne: function(query, update, callback) {
                        outcome.updates.push({collection: name, query: query, update: update});
                        callback(null);
                    }
                };
            }
        };
        var res = {
            status: function(code) {
                outcome.status = code;
                return res;
            },
            send: function(value) {
                outcome.sent = value;
                done();
            },
            end: function() {
                done();
            }
        };
        var app = {
            post: function(pattern, handler) {
                Promise.resolve(handler(req, res, function() {})).catch(reject);
            }
        };
        /* eslint-disable security/detect-eval-with-expression */
        eval(REMOVE_UPLOAD + "\n" + source);
        /* eslint-enable security/detect-eval-with-expression */
    });
}

/**
 * Check a stored icon is a 72x72 PNG
 * @param {Buffer} buffer - stored icon
 * @returns {Promise<void>} resolves when checked
 */
async function shouldBeIcon(buffer) {
    Buffer.isBuffer(buffer).should.equal(true);
    var icon = await jimp.Jimp.read(buffer);
    icon.mime.should.equal("image/png");
    icon.bitmap.width.should.equal(72);
    icon.bitmap.height.should.equal(72);
    jimp.intToRGBA(icon.getPixelColor(36, 36)).should.eql({r: 0, g: 255, b: 0, a: 255});
}

describe("dashboard icon upload routes", function() {
    after(function() {
        uploads.forEach(function(file) {
            try {
                fs.unlinkSync(file);
            }
            catch (e) {
                // removed by the route
            }
        });
    });

    describe("/apps/icon", function() {
        it("stores a PNG upload as a 72x72 PNG app icon", async function() {
            var file = upload(await image(200, 100, jimp.JimpMime.png), "png");
            var outcome = await post(APPS_ICON, {
                body: {app_image_id: APP_ID},
                files: {app_image: {path: file, type: "image/png"}},
                session: {uid: MEMBER_ID}
            }, {global_admin: true});

            outcome.status.should.equal(200);
            outcome.sent.should.equal("appimages/" + APP_ID + ".png");
            outcome.saved.should.have.length(1);
            outcome.saved[0].category.should.equal("appimages");
            outcome.saved[0].options.should.eql({id: APP_ID + ".png", writeMode: "overwrite"});
            await shouldBeIcon(outcome.saved[0].data);
            outcome.updates.should.eql([{collection: "apps", query: {_id: "oid:" + APP_ID}, update: {$set: {has_image: true}}}]);
            fs.existsSync(file).should.equal(false, "the temp file was not removed");
        });

        it("stores a JPEG upload as a 72x72 PNG app icon", async function() {
            var file = upload(await image(90, 160, jimp.JimpMime.jpeg), "jpg");
            var outcome = await post(APPS_ICON, {
                body: {app_image_id: APP_ID},
                files: {app_image: {path: file, type: "image/jpeg"}},
                session: {uid: MEMBER_ID}
            }, {global_admin: true});

            outcome.saved.should.have.length(1);
            var icon = await jimp.Jimp.read(outcome.saved[0].data);
            icon.mime.should.equal("image/png");
            icon.bitmap.width.should.equal(72);
            icon.bitmap.height.should.equal(72);
        });

        it("answers 400 without storing anything for a file that is not an image", async function() {
            var file = upload(Buffer.from("not an image at all"), "png");
            var outcome = await post(APPS_ICON, {
                body: {app_image_id: APP_ID},
                files: {app_image: {path: file, type: "image/png"}},
                session: {uid: MEMBER_ID}
            }, {global_admin: true});

            outcome.status.should.equal(400);
            outcome.sent.should.equal(false);
            outcome.saved.should.eql([]);
            outcome.updates.should.eql([]);
        });

        it("refuses a type that is not png, gif or jpeg", async function() {
            var file = upload(await image(72, 72, jimp.JimpMime.png), "bmp");
            var outcome = await post(APPS_ICON, {
                body: {app_image_id: APP_ID},
                files: {app_image: {path: file, type: "image/bmp"}},
                session: {uid: MEMBER_ID}
            }, {global_admin: true});

            outcome.sent.should.equal(false);
            outcome.saved.should.eql([]);
        });
    });

    describe("/member/icon", function() {
        it("stores a GIF upload as a 72x72 PNG member icon", async function() {
            var file = upload(await image(120, 120, jimp.JimpMime.gif), "gif");
            var outcome = await post(MEMBER_ICON, {
                body: {member_image_id: MEMBER_ID},
                files: {member_image: {path: file, type: "image/gif"}},
                session: {uid: MEMBER_ID}
            }, {_id: MEMBER_ID});

            outcome.status.should.equal(200);
            outcome.sent.should.equal("memberimages/" + MEMBER_ID + ".png");
            outcome.saved.should.have.length(1);
            outcome.saved[0].category.should.equal("memberimages");
            await shouldBeIcon(outcome.saved[0].data);
            outcome.updates.should.eql([{collection: "members", query: {_id: "oid:" + MEMBER_ID}, update: {$set: {member_image: "memberimages/" + MEMBER_ID + ".png"}}}]);
            fs.existsSync(file).should.equal(false, "the temp file was not removed");
        });

        it("answers 400 and removes the upload when the file is not an image", async function() {
            var file = upload(Buffer.from("GIF89a but not really"), "gif");
            var outcome = await post(MEMBER_ICON, {
                body: {member_image_id: MEMBER_ID},
                files: {member_image: {path: file, type: "image/gif"}},
                session: {uid: MEMBER_ID}
            }, {_id: MEMBER_ID});

            outcome.status.should.equal(400);
            outcome.sent.should.equal(false);
            outcome.saved.should.eql([]);
            outcome.updates.should.eql([]);
            fs.existsSync(file).should.equal(false, "the rejected upload was left behind");
        });
    });
});
