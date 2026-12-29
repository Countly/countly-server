var should = require("should");
var authorize = require("../../api/utils/authorizer.js");
var membersUtility = require("../../frontend/express/libs/members.js");

// Sign-ins verified by another system (Active Directory, Azure, LDAP, ...) save the member
// with membersUtility.createMember and open the session with
// membersUtility.loginWithExternalAuthentication. Usernames are not unique, so a caller that
// knows which member it saved passes the id.

/**
 * Whether a query selects a document. Covers plain values and $or.
 * @param {object} query - the query
 * @param {object} doc - the stored document
 * @returns {boolean} true when it does
 */
function matches(query, doc) {
    return Object.keys(query).every(function(field) {
        if (field === "$or") {
            return query.$or.some(function(branch) {
                return matches(branch, doc);
            });
        }
        return doc[field] === query[field];
    });
}

/**
 * In-memory stand-in for the countly db, holding only members
 * @param {object[]} members - the members, changed in place
 * @returns {object} fake db
 */
function fakeDb(members) {
    return {
        collection: function() {
            return {
                findOne: function(query, callback) {
                    // the driver answers null when nothing matches
                    callback(null, members.find(function(doc) {
                        return matches(query, doc);
                    }) || null);
                },
                find: function(query) {
                    return {
                        toArray: function(callback) {
                            callback(null, members.filter(function(doc) {
                                return matches(query, doc);
                            }));
                        }
                    };
                },
                update: function(query, update) {
                    // the options before the callback can be left out
                    var callback = arguments[arguments.length - 1];
                    var doc = members.find(function(row) {
                        return matches(query, row);
                    });
                    if (!doc) {
                        doc = {_id: "created"};
                        members.push(doc);
                    }
                    Object.assign(doc, update.$set);
                    callback(null);
                },
                remove: function(query, callback) {
                    for (var i = members.length - 1; i >= 0; i--) {
                        if (matches(query, members[i])) {
                            members.splice(i, 1);
                        }
                    }
                    callback(null);
                }
            };
        }
    };
}

describe("membersUtility.loginWithExternalAuthentication", function() {
    var savedDb;
    var savedSave;

    beforeEach(function() {
        savedDb = membersUtility.db;
        savedSave = authorize.save;
        authorize.save = function(options) {
            options.callback(null, "token");
        };
        membersUtility.db = fakeDb([
            {_id: "m-local", username: "jdoe", email: "admin@example.com"},
            {_id: "m-directory", username: "jdoe", email: "john.doe@acme.com"},
            {_id: "m-locked", username: "locked", email: "locked@example.com", locked: true}
        ]);
    });

    afterEach(function() {
        membersUtility.db = savedDb;
        authorize.save = savedSave;
    });

    /**
     * Run a login
     * @param {string} username - the username in the request
     * @param {string=} memberId - the member id passed by the caller
     * @returns {Promise<object>} the member and flag the callback got, and the session
     */
    function login(username, memberId) {
        return new Promise(function(resolve) {
            var session = {
                regenerate: function(callback) {
                    callback();
                }
            };
            membersUtility.loginWithExternalAuthentication({body: {username: username}, session: session}, {set: function() {}}, function(member, loggedIn) {
                resolve({member: member, loggedIn: loggedIn, session: session});
            }, memberId);
        });
    }

    it("logs in the member with the id passed, when another member has the same username", async function() {
        var result = await login("jdoe", "m-directory");
        result.loggedIn.should.equal(true);
        result.member._id.should.equal("m-directory");
        result.session.uid.should.equal("m-directory");
    });

    it("logs in the member with the id passed, when the username in the request is not the one stored", async function() {
        var result = await login("jdoe@acme.com", "m-directory");
        result.loggedIn.should.equal(true);
        result.session.uid.should.equal("m-directory");
    });

    it("finds the member by username when no id is passed", async function() {
        var result = await login(" jdoe ");
        result.loggedIn.should.equal(true);
        result.session.uid.should.equal("m-local");
    });

    it("refuses when no member has the username", async function() {
        var result = await login("nobody");
        should(result.member).not.be.ok();
        result.loggedIn.should.equal(false);
        should(result.session.uid).equal(undefined);
    });

    it("refuses when no member has the id passed, even if one has the username", async function() {
        var result = await login("jdoe", "m-gone");
        should(result.member).not.be.ok();
        result.loggedIn.should.equal(false);
        should(result.session.uid).equal(undefined);
    });

    it("opens no session for a locked member", async function() {
        var result = await login("locked", "m-locked");
        result.loggedIn.should.equal(false);
        should(result.session.uid).equal(undefined);
    });
});

describe("membersUtility.createMember with deleteDuplicate", function() {
    var savedDb;
    var members;

    beforeEach(function() {
        savedDb = membersUtility.db;
        members = [];
        membersUtility.db = fakeDb(members);
    });

    afterEach(function() {
        membersUtility.db = savedDb;
    });

    it("updates an Active Directory member in place when they sign in with their other name", async function() {
        members.push({_id: "m1", username: "jdoe", email: "john.doe@acme.com", provider: "ad", provider_id: "jdoe", api_key: "key", created_at: 1});

        await membersUtility.createMember({_id: "jdoe@acme.com", username: "jdoe", email: "john.doe@acme.com", full_name: "John Doe"}, "ad", true);

        members.should.have.length(1);
        members[0]._id.should.equal("m1");
        members[0].api_key.should.equal("key");
        members[0].created_at.should.equal(1);
        members[0].provider_id.should.equal("jdoe@acme.com");
    });

    it("still replaces a Countly member who has the email of an Active Directory sign-in", async function() {
        members.push({_id: "m1", username: "john", email: "john.doe@acme.com", api_key: "key"});

        await membersUtility.createMember({_id: "jdoe", username: "jdoe", email: "john.doe@acme.com", full_name: "John Doe"}, "ad", true);

        members.should.have.length(1);
        members[0]._id.should.equal("created");
        members[0].provider.should.equal("ad");
    });

    it("still merges two Active Directory members who match into one", async function() {
        members.push({_id: "m1", username: "jdoe", email: "old@acme.com", provider: "ad", provider_id: "jdoe", api_key: "key1"});
        members.push({_id: "m2", username: "jdoe@acme.com", email: "john.doe@acme.com", provider: "ad", provider_id: "jdoe@acme.com", api_key: "key2"});

        await membersUtility.createMember({_id: "jdoe", username: "jdoe", email: "john.doe@acme.com", full_name: "John Doe"}, "ad", true);

        members.should.have.length(1);
        members[0]._id.should.equal("created");
    });

    it("still replaces an Azure member whose provider id changed", async function() {
        members.push({_id: "m1", username: "john.doe@acme.com", email: "john.doe@acme.com", provider: "azure", provider_id: "azure-1", api_key: "key"});

        await membersUtility.createMember({_id: "azure-2", username: "john.doe@acme.com", email: "john.doe@acme.com", full_name: "John Doe"}, "azure", true);

        members.should.have.length(1);
        members[0]._id.should.equal("created");
        members[0].provider_id.should.equal("azure-2");
    });
});
