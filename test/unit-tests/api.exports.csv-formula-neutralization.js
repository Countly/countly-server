require("should");
var zlib = require("zlib");
var Readable = require("stream").Readable;
var Writable = require("stream").Writable;
var exportsApi = require("../../api/parts/data/exports.js");

// Analytics data is written by whoever holds the app key, which ships inside published
// SDKs, so cell contents are attacker-influenced. If an exported cell reaches a
// spreadsheet client starting with a formula introducer, the client parses it as a
// formula rather than text.
//
// CSV quoting is not protection: the quotes are the text qualifier and the client strips
// them while parsing. The streamed export path quoted but never neutralized, and the
// non-streaming path neutralized only four of the six prefixes.
//
// Both directions matter. A dangerous cell must be defanged, and an ordinary cell must
// come through untouched, or every export quietly grows stray characters.
describe("csv formula neutralization on export", function() {
    // The marker the implementation prepends. Kept in one place because the assertions
    // below were written against a backtick while the code prepends an apostrophe, which
    // made the only case that checked the marker fail and left the "leaves ordinary
    // values alone" ones passing for any output at all.
    var MARKER = "'";
    /**
     * Run the streamed CSV writer over one document and return the raw output.
     * @param {object} doc - the document to stream
     * @param {object} projection - projection to pass, or undefined for none
     * @returns {Promise<string>} the written CSV
     */
    function streamCsv(doc, projection) {
        return new Promise(function(resolve) {
            var out = [];
            var res = {
                writeHead: function() {},
                write: function(s) {
                    out.push(s);
                },
                end: function() {
                    resolve(out.join(""));
                }
            };
            var stream = {
                stream: function() {
                    return Readable.from([doc]);
                },
                once: function(ev, cb) {
                    if (ev === "close") {
                        setTimeout(cb, 0);
                    }
                }
            };
            var options = {filename: "t", type: "csv", writeHeaders: true, streamOptions: {}};
            if (projection) {
                options.projection = projection;
            }
            exportsApi.stream({res: res}, stream, options);
        });
    }

    /**
     * Split a CSV line into cells the way a spreadsheet client would, dropping the
     * text qualifier, so the assertions are about what the client actually sees.
     * @param {string} line - one CSV line
     * @returns {Array} cell values without their surrounding quotes
     */
    function cells(line) {
        return line.split('","').map(function(c) {
            return c.replace(/^"/, "").replace(/"$/, "");
        });
    }

    var DANGEROUS = ["=", "+", "-", "@", "\t", "\r"];

    /**
     * Assert no cell in the output would be read as a formula.
     * @param {string} csv - raw CSV output
     * @returns {void}
     */
    function noFormulaCells(csv) {
        csv.split("\r\n").filter(Boolean).forEach(function(line) {
            cells(line).forEach(function(v) {
                if (v.length) {
                    DANGEROUS.indexOf(v[0]).should.equal(-1, "cell parsed as formula: " + JSON.stringify(v));
                }
            });
        });
    }

    describe("streamed export, projection given (skips flattenObject)", function() {
        it("neutralizes every formula prefix in the values", async function() {
            var csv = await streamCsv({
                a: '=WEBSERVICE("https://attacker.example/x")',
                b: "+SUM(1,1)",
                c: "-1+1",
                d: "@SUM(1,1)",
                e: "\t=HYPERLINK(\"https://attacker.example\",\"c\")",
                f: "\r=1+1"
            }, {a: 1, b: 1, c: 1, d: 1, e: 1, f: 1});
            noFormulaCells(csv);
        });

        it("neutralizes the header cells too, since segment keys are attacker supplied", async function() {
            var csv = await streamCsv({ok: "x"}, {"=EVILHEADER()": 1, ok: 1});
            noFormulaCells(csv);
            csv.split("\r\n")[0].indexOf(MARKER + "=EVILHEADER()").should.be.above(-1);
        });

        it("leaves ordinary values alone", async function() {
            var csv = await streamCsv({a: "plain", b: "user@example.com", c: "a=b"}, {a: 1, b: 1, c: 1});
            csv.indexOf(MARKER).should.equal(-1);
        });
    });

    describe("streamed export, no projection (also passes through flattenObject)", function() {
        it("neutralizes, and does so exactly once", async function() {
            // flattenObject returns raw values and processCSVvalue marks them, so each
            // cell carries one marker
            var csv = await streamCsv({v: '=WEBSERVICE("http://x")', t: "\t=Y()"});
            noFormulaCells(csv);
            (csv.match(new RegExp(MARKER + "+", "g")) || []).forEach(function(run) {
                run.length.should.equal(1);
            });
        });

        it("does not add a second marker to a value that already begins with one", async function() {
            var csv = await streamCsv({v: MARKER + "=already"});
            (csv.match(new RegExp(MARKER + "+", "g")) || []).forEach(function(run) {
                run.length.should.equal(1);
            });
        });
    });

    describe("non-streaming convertData", function() {
        it("covers the leading tab and carriage return it used to miss", function() {
            var csv = exportsApi.convertData([{a: "\t=Y()", b: "\r=Z()"}], "csv");
            noFormulaCells(csv.split("\n").join("\r\n"));
        });

        it("still covers the four it always did", function() {
            var csv = exportsApi.convertData([{a: "=X()", b: "+X()", c: "-X()", d: "@X()"}], "csv");
            noFormulaCells(csv.split("\n").join("\r\n"));
        });

        it("leaves ordinary values alone", function() {
            var csv = exportsApi.convertData([{a: "plain", b: "user@example.com"}], "csv");
            csv.indexOf(MARKER).should.equal(-1);
        });
    });

    describe("formats that are not csv", function() {
        // json is written as is, without flattenObject. The xls and xlsx writers do use
        // it; they are covered with the nested values below.
        it("leaves the value alone in json", function() {
            var json = exportsApi.convertData([{a: "=WEBSERVICE(\"http://x\")", b: "\t=Y()"}], "json");
            json.indexOf(MARKER).should.equal(-1);
            JSON.parse(json)[0].a.should.equal("=WEBSERVICE(\"http://x\")");
        });
    });

    describe("nested values, flattened to parent_child columns", function() {
        // Every format but json goes through flattenObject. It used to neutralize the
        // values it lifted out of nested objects, so xls and xlsx cells carried a marker
        // for "n_b" but not for the same value at the top level.

        /**
         * A fresh document per call: flattenArray replaces the entries it is given.
         * @returns {object} document with formula-looking values on three levels
         */
        function nestedDoc() {
            return {a: "=1+1", n: {b: "=1+1", m: {c: "@SUM(1,1)"}, l: ["+1", "x"]}};
        }
        var HEADER = ["a", "n_b", "n_m_c", "n_l"];
        var RAW = ["=1+1", "=1+1", "@SUM(1,1)", "+1, x"];
        var MARKED = RAW.map(function(v) {
            return MARKER + v;
        });

        /**
         * Collect a readable stream.
         * @param {Readable} stream - stream to read to its end
         * @returns {Promise<Buffer>} everything it emitted
         */
        async function collect(stream) {
            var chunks = [];
            for await (var chunk of stream) {
                chunks.push(chunk);
            }
            return Buffer.concat(chunks);
        }

        /**
         * Run the streamed writer for any format over one document.
         * @param {object} doc - the document to stream
         * @param {string} type - export type
         * @param {object} streamOptions - cursor stream options, fromDatabase passes a transform for json
         * @returns {Promise<Buffer>} the written file
         */
        function streamExport(doc, type, streamOptions) {
            return new Promise(function(resolve, reject) {
                var out = [];
                var res = new Writable({
                    write: function(chunk, encoding, cb) {
                        out.push(chunk);
                        cb();
                    }
                });
                res.writeHead = function() {};
                res.on("error", reject);
                res.on("finish", function() {
                    resolve(Buffer.concat(out));
                });
                var stream = {
                    stream: function() {
                        return Readable.from([doc]);
                    },
                    once: function(ev, cb) {
                        if (ev === "close") {
                            setTimeout(cb, 0);
                        }
                    }
                };
                exportsApi.stream({res: res}, stream, {filename: "t", type: type, writeHeaders: true, streamOptions: streamOptions || {}});
            });
        }

        /**
         * Read the text cells of the first worksheet, through the zip central directory.
         * @param {Buffer} file - xlsx file
         * @returns {Array} rows of cell texts
         */
        function sheetRows(file) {
            var end = file.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
            var entry = file.readUInt32LE(end + 16);
            for (var left = file.readUInt16LE(end + 10); left > 0; left--) {
                var nameLength = file.readUInt16LE(entry + 28);
                var name = file.toString("utf8", entry + 46, entry + 46 + nameLength);
                if (/^xl\/worksheets\/[^/]+\.xml$/.test(name)) {
                    var local = file.readUInt32LE(entry + 42);
                    var start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28);
                    var body = file.subarray(start, start + file.readUInt32LE(entry + 20));
                    var xml = (file.readUInt16LE(entry + 10) === 8 ? zlib.inflateRawSync(body) : body).toString("utf8");
                    return xml.match(/<row[\s\S]*?<\/row>/g).map(function(row) {
                        return Array.from(row.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g), function(m) {
                            return m[1];
                        });
                    });
                }
                entry += 46 + nameLength + file.readUInt16LE(entry + 30) + file.readUInt16LE(entry + 32);
            }
            throw new Error("no worksheet in the file");
        }

        ["xls", "xlsx"].forEach(function(type) {
            it("leaves them unchanged in buffered " + type, async function() {
                var file = await collect(exportsApi.convertData([nestedDoc()], type));
                sheetRows(file).should.eql([HEADER, RAW]);
            });

            it("leaves them unchanged in streamed " + type, async function() {
                // without a projection the header row is written last
                sheetRows(await streamExport(nestedDoc(), type)).should.eql([RAW, HEADER]);
            });
        });

        it("leaves them unchanged in buffered json", function() {
            JSON.parse(exportsApi.convertData([nestedDoc()], "json")).should.eql([nestedDoc()]);
        });

        it("leaves them unchanged in streamed json", async function() {
            var file = await streamExport(nestedDoc(), "json", {transform: JSON.stringify});
            JSON.parse(file.toString()).should.eql([nestedDoc()]);
        });

        it("neutralizes them once in buffered csv", function() {
            var lines = exportsApi.convertData([nestedDoc()], "csv").split("\n");
            lines.map(cells).should.eql([HEADER, MARKED]);
        });

        it("neutralizes them once in streamed csv", async function() {
            var lines = (await streamCsv(nestedDoc())).split("\r\n").filter(Boolean);
            lines.map(cells).should.eql([MARKED, HEADER]);
        });

        it("neutralizes a header built from a nested key in both csv writers", async function() {
            var buffered = exportsApi.convertData([{"=n": {b: "x"}}], "csv").split("\n");
            cells(buffered[0]).should.eql([MARKER + "=n_b"]);
            var streamed = (await streamCsv({"=n": {b: "x"}})).split("\r\n").filter(Boolean);
            streamed.map(cells).should.eql([["x"], [MARKER + "=n_b"]]);
        });
    });

    describe("values that are not strings", function() {
        it("passes numbers through untouched, including negative ones", async function() {
            // a JS number cannot introduce a formula, and prefixing it would corrupt the
            // exported figure
            var csv = await streamCsv({n: -5, z: 0, b: true}, {n: 1, z: 1, b: 1});
            csv.indexOf(MARKER).should.equal(-1);
            csv.should.match(/-5/);
        });
    });
});
