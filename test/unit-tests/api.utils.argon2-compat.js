require("should");
var argon2 = require("argon2");
var common = require("../../api/utils/common.js");

// Member passwords are stored as argon2 PHC strings (api/parts/mgmt/users.js,
// frontend/express/app.js, frontend/express/libs/members.js). A dependency bump
// must keep verifying hashes written by every argon2 version Countly shipped.
// The fixtures below hash PASSWORD with the salt "countly-fixed-salt-16" and
// the default options, as produced by the argon2 version named in each case.
var PASSWORD = "Countly-pw-1!";
var STORED = {
    // argon2 <= 0.45.0 and >= 0.45.2: parameters in the m,t,p order
    "argon2 0.31.2 / 0.41.1 / 0.45.2": "$argon2id$v=19$m=65536,t=3,p=4$Y291bnRseS1maXhlZC1zYWx0LTE2$OqeN8+dmoFP9Rh4AuM3DNjQzaV2Slnlsi9NZyw+i/eg",
    // argon2 0.45.1 wrote the parameters in the m,p,t order (fixed in 0.45.2)
    "argon2 0.45.1": "$argon2id$v=19$m=65536,p=4,t=3$Y291bnRseS1maXhlZC1zYWx0LTE2$OqeN8+dmoFP9Rh4AuM3DNjQzaV2Slnlsi9NZyw+i/eg"
};

describe("argon2 password hashes", function() {
    Object.keys(STORED).forEach(function(source) {
        it("verifies a hash stored by " + source, async function() {
            (await argon2.verify(STORED[source], PASSWORD)).should.be.true();
            (await argon2.verify(STORED[source], PASSWORD + "x")).should.be.false();
        });
    });

    it("common.argon2Hash writes argon2id with the default cost, and it verifies", async function() {
        var hash = await common.argon2Hash(PASSWORD);
        hash.should.match(/^\$argon2id\$v=19\$m=65536,t=3,p=4\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/);
        hash.should.not.equal(await common.argon2Hash(PASSWORD));
        (await argon2.verify(hash, PASSWORD)).should.be.true();
        (await argon2.verify(hash, "wrong")).should.be.false();
    });

    it("hashes the same password and salt to the same digest as earlier versions", async function() {
        var hash = await argon2.hash(PASSWORD, {salt: Buffer.from("countly-fixed-salt-16")});
        hash.should.equal(STORED["argon2 0.31.2 / 0.41.1 / 0.45.2"]);
    });
});
