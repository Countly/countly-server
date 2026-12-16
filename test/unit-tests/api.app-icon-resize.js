require("should");
var fs = require("fs");
var os = require("os");
var path = require("path");
var jimp = require("jimp");

// App and member icons are all made the same way: the upload is read with
// jimp.Jimp.read(tmp_path), cropped to fill 72x72 with cover() and written out
// as PNG. That happens in /i/apps/create and /i/apps/update (api/parts/mgmt/apps.js)
// and in the /apps/icon and /member/icon dashboard routes (frontend/express/app.js),
// and /member/icon also relies on Jimp.read rejecting a file that is not an image.
//
// These tests pin what that pipeline has to produce, so a jimp upgrade that
// changes it (jimp 2.0 reworked cover() alignment and alpha handling) fails here
// instead of in a customer's app list.

var ROOT = path.join(__dirname, "../..");
var IMAGES = path.join(ROOT, "frontend/express/public/images");
var PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

var RED = 0xff0000ff;
var GREEN = 0x00ff00ff;
var BLUE = 0x0000ffff;
var CLEAR = 0x00000000;

var tmpFiles = [];

/**
 * Write a buffer to a temp file, the way formidable hands uploads to the routes
 * @param {Buffer} buffer - file content
 * @param {string} ext - file extension
 * @returns {string} the temp file path
 */
function tmpFile(buffer, ext) {
    var file = path.join(os.tmpdir(), "cly-icon-test-" + process.pid + "-" + tmpFiles.length + "." + ext);
    fs.writeFileSync(file, buffer);
    tmpFiles.push(file);
    return file;
}

/**
 * The icon pipeline exactly as the call sites run it
 * @param {string} tmpPath - path of the uploaded file
 * @returns {Promise<Buffer>} the stored icon
 */
async function makeIcon(tmpPath) {
    var icon = await jimp.Jimp.read(tmpPath);
    return icon.cover({h: 72, w: 72}).getBuffer(jimp.JimpMime.png);
}

/**
 * An image split into three equal stripes, red, green and blue
 * @param {number} width - image width
 * @param {number} height - image height
 * @param {boolean} vertical - stripes run top to bottom (split along the width) when true
 * @returns {object} the jimp image
 */
function stripes(width, height, vertical) {
    var image = new jimp.Jimp({width: width, height: height, color: CLEAR});
    var colors = [RED, GREEN, BLUE];
    for (var x = 0; x < width; x++) {
        for (var y = 0; y < height; y++) {
            var i = vertical ? Math.floor(x * 3 / width) : Math.floor(y * 3 / height);
            image.setPixelColor(colors[i], x, y);
        }
    }
    return image;
}

/**
 * Decode a stored icon and check it is a 72x72 PNG
 * @param {Buffer} buffer - what the pipeline produced
 * @returns {Promise<object>} the decoded image
 */
async function decodeIcon(buffer) {
    Buffer.isBuffer(buffer).should.equal(true);
    buffer.subarray(0, 8).equals(PNG_MAGIC).should.equal(true, "the stored icon is not a PNG");
    var image = await jimp.Jimp.read(buffer);
    image.bitmap.width.should.equal(72);
    image.bitmap.height.should.equal(72);
    return image;
}

/**
 * Pixel at x,y as {r, g, b, a}
 * @param {object} image - jimp image
 * @param {number} x - column
 * @param {number} y - row
 * @returns {object} the pixel
 */
function px(image, x, y) {
    return jimp.intToRGBA(image.getPixelColor(x, y));
}

describe("app and member icon resizing", function() {
    after(function() {
        tmpFiles.forEach(function(file) {
            try {
                fs.unlinkSync(file);
            }
            catch (e) {
                // already gone
            }
        });
    });

    describe("call sites", function() {
        // If a call site stops using this exact pipeline, the cases below no
        // longer describe what it stores, so fail and make someone look.
        var PIPELINE = ".cover({h: 72, w: 72}).getBuffer(jimp.JimpMime.png)";

        it("api/parts/mgmt/apps.js builds the app icon with the tested pipeline", function() {
            var src = fs.readFileSync(path.join(ROOT, "api/parts/mgmt/apps.js"), "utf8");
            src.split("jimp.Jimp.read(tmp_path)").length.should.equal(2);
            src.split(PIPELINE).length.should.equal(2);
        });

        it("frontend/express/app.js builds app and member icons with the tested pipeline", function() {
            var src = fs.readFileSync(path.join(ROOT, "frontend/express/app.js"), "utf8");
            // /apps/icon, plus /member/icon's validation read and its resize
            src.split("jimp.Jimp.read(tmp_path)").length.should.equal(4);
            src.split(PIPELINE).length.should.equal(3);
        });
    });

    describe("output", function() {
        it("turns a square PNG into a 72x72 PNG", async function() {
            var image = await decodeIcon(await makeIcon(path.join(IMAGES, "default_app_icon.png")));
            px(image, 36, 36).a.should.equal(255);
        });

        it("turns a JPEG into a 72x72 PNG", async function() {
            var jpeg = await stripes(120, 120, true).getBuffer(jimp.JimpMime.jpeg);
            var image = await decodeIcon(await makeIcon(tmpFile(jpeg, "jpg")));
            var center = px(image, 36, 36);
            center.g.should.be.above(200);
            center.r.should.be.below(60);
            center.b.should.be.below(60);
        });

        it("turns a GIF into a 72x72 PNG", async function() {
            var gif = await stripes(90, 90, false).getBuffer(jimp.JimpMime.gif);
            var image = await decodeIcon(await makeIcon(tmpFile(gif, "gif")));
            px(image, 36, 0).r.should.be.above(200);
            px(image, 36, 71).b.should.be.above(200);
        });

        it("scales a small image up to 72x72", async function() {
            var small = new jimp.Jimp({width: 16, height: 16, color: GREEN});
            var image = await decodeIcon(await makeIcon(tmpFile(await small.getBuffer(jimp.JimpMime.png), "png")));
            px(image, 0, 0).should.eql({r: 0, g: 255, b: 0, a: 255});
            px(image, 71, 71).should.eql({r: 0, g: 255, b: 0, a: 255});
        });

        it("reads the upload by content, whatever the temp file is named", async function() {
            // formidable temp files keep the client's extension, which can lie
            var jpeg = await stripes(60, 60, true).getBuffer(jimp.JimpMime.jpeg);
            await decodeIcon(await makeIcon(tmpFile(jpeg, "png")));
        });
    });

    describe("cropping", function() {
        // cover() fills 72x72 and crops the overflow evenly from both sides, so
        // a three-stripe image keeps only its middle stripe. jimp 2.0 changed
        // cover() alignment, and an off-center crop would show the red or blue
        // stripe at the edges.

        it("crops a wide image from the center", async function() {
            var wide = await stripes(300, 100, true).getBuffer(jimp.JimpMime.png);
            var image = await decodeIcon(await makeIcon(tmpFile(wide, "png")));
            [[0, 0], [71, 0], [36, 36], [0, 71], [71, 71]].forEach(function(p) {
                px(image, p[0], p[1]).should.eql({r: 0, g: 255, b: 0, a: 255}, "pixel " + p);
            });
        });

        it("crops a tall image from the middle", async function() {
            var tall = await stripes(100, 300, false).getBuffer(jimp.JimpMime.png);
            var image = await decodeIcon(await makeIcon(tmpFile(tall, "png")));
            [[0, 0], [71, 0], [36, 36], [0, 71], [71, 71]].forEach(function(p) {
                px(image, p[0], p[1]).should.eql({r: 0, g: 255, b: 0, a: 255}, "pixel " + p);
            });
        });
    });

    describe("transparency", function() {
        it("keeps transparent areas transparent", async function() {
            var image = await decodeIcon(await makeIcon(path.join(IMAGES, "favicon.png")));
            px(image, 0, 0).a.should.equal(0);
        });

        it("does not darken the edges of a transparent icon", async function() {
            // a green disc on a transparent background: resizing must not blend
            // the black of the transparent pixels into the anti-aliased edge
            var disc = new jimp.Jimp({width: 50, height: 50, color: CLEAR});
            for (var x = 0; x < 50; x++) {
                for (var y = 0; y < 50; y++) {
                    if ((x - 24.5) * (x - 24.5) + (y - 24.5) * (y - 24.5) <= 20 * 20) {
                        disc.setPixelColor(GREEN, x, y);
                    }
                }
            }
            var image = await decodeIcon(await makeIcon(tmpFile(await disc.getBuffer(jimp.JimpMime.png), "png")));
            var edge = 0;
            for (var i = 0; i < 72; i++) {
                for (var j = 0; j < 72; j++) {
                    var p = px(image, i, j);
                    if (p.a > 0 && p.a < 255) {
                        edge++;
                        p.g.should.be.above(200, "edge pixel " + i + "," + j + " darkened: " + JSON.stringify(p));
                    }
                }
            }
            edge.should.be.above(0, "the disc should have anti-aliased edge pixels");
        });
    });

    describe("invalid uploads", function() {
        it("rejects a file that is not an image", async function() {
            var file = tmpFile(Buffer.from("this is not an image"), "png");
            await jimp.Jimp.read(file).should.be.rejected();
        });

        it("rejects a truncated PNG", async function() {
            var png = await new jimp.Jimp({width: 40, height: 40, color: GREEN}).getBuffer(jimp.JimpMime.png);
            var file = tmpFile(png.subarray(0, 40), "png");
            await makeIcon(file).should.be.rejected();
        });

        it("rejects a tiny file whose header claims a huge image, without decoding it", async function() {
            // A 40 byte GIF that says it is 20000x20000 (400 megapixels). jimp 1.x
            // decoded it, allocating about 1 GB for one upload; jimp 2 refuses
            // anything over 100 megapixels before allocating. Any member can
            // upload their own avatar, so this must stay refused.
            var header = Buffer.alloc(13);
            header.write("GIF89a");
            header.writeUInt16LE(20000, 6);
            header.writeUInt16LE(20000, 8);
            var frame = Buffer.from([0x2c, 0, 0, 0, 0, 0x20, 0x4e, 0x20, 0x4e, 0, 2, 2, 0x44, 0x01, 0, 0x3b]);
            var file = tmpFile(Buffer.concat([header, frame]), "gif");
            var started = Date.now();
            await makeIcon(file).should.be.rejectedWith(/megapixels/);
            (Date.now() - started).should.be.below(2000);
        });
    });
});
