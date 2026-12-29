require("should");
var common = require("../../api/utils/common.js");
var plugins = require("../../plugins/pluginManager.js");
var usersApi = require("../../api/parts/mgmt/users.js");

// Failed sign-ins are counted under the name typed. An Active Directory member's username is
// the account name, while the name typed can be the userPrincipalName, so the blocked flag in
// the users list and the admin unblock look at every name the member signs in with.

describe("login block of a member who signs in with another name than the username", function() {
    var saved;
    var members;
    var counters;
    var membersError;
    var removed;
    var john;

    beforeEach(function() {
        saved = {db: common.db, returnOutput: common.returnOutput, returnMessage: common.returnMessage, getConfig: plugins.getConfig};
        john = {_id: "m-john", username: "jdoe", email: "john.doe@acme.com", provider: "ad", provider_id: "jdoe@acme.com"};
        members = [john];
        counters = [];
        membersError = null;
        removed = [];

        plugins.getConfig = function() {
            return {login_tries: 3, login_wait: 300};
        };
        common.db = {
            collection: function(name) {
                return {
                    find: function(query) {
                        return {
                            toArray: function(callback) {
                                if (name === "failed_logins") {
                                    return callback(null, counters);
                                }
                                if (membersError) {
                                    return callback(membersError);
                                }
                                callback(null, members.filter(function(member) {
                                    return !("username" in query) || member.username === query.username;
                                }));
                            }
                        };
                    },
                    remove: function(query, callback) {
                        removed = removed.concat(query._id.$in);
                        callback(null);
                    }
                };
            }
        };
    });

    afterEach(function() {
        common.db = saved.db;
        common.returnOutput = saved.returnOutput;
        common.returnMessage = saved.returnMessage;
        plugins.getConfig = saved.getConfig;
    });

    /**
     * Run a users API call
     * @param {Function} call - the API function
     * @param {object} qstring - its query string
     * @returns {Promise<any>} what it answered
     */
    function run(call, qstring) {
        return new Promise(function(resolve, reject) {
            common.returnOutput = function(params, output) {
                resolve(output);
            };
            common.returnMessage = function(params, status, message) {
                reject(new Error(status + " " + message));
            };
            call({member: {api_key: "admin-key"}, qstring: qstring});
        });
    }

    /**
     * A counter that blocks a name now
     * @param {string} name - the name failures were counted under
     * @returns {object} the failed_logins document
     */
    function blockOf(name) {
        return {_id: JSON.stringify(["login", name]), fails: 3, lastFail: Math.floor(Date.now() / 1000)};
    }

    it("shows a block under the username", async function() {
        counters = [blockOf("jdoe")];
        var users = await run(usersApi.getAllUsers, {});
        users["m-john"].blocked.should.equal(true);
    });

    it("shows a block under the name last signed in with", async function() {
        counters = [blockOf("jdoe@acme.com")];
        var users = await run(usersApi.getAllUsers, {});
        users["m-john"].blocked.should.equal(true);
    });

    it("shows a block under the email", async function() {
        counters = [blockOf("john.doe@acme.com")];
        var users = await run(usersApi.getAllUsers, {});
        users["m-john"].blocked.should.equal(true);
    });

    it("shows no block when none of the names has one", async function() {
        counters = [blockOf("someone.else@acme.com")];
        var users = await run(usersApi.getAllUsers, {});
        users["m-john"].blocked.should.equal(false);
    });

    it("does not read another provider's id as a sign-in name", async function() {
        members = [{_id: "m-okta", username: "someone", email: "someone@example.com", provider: "okta", provider_id: "jdoe@acme.com"}];
        counters = [blockOf("jdoe@acme.com")];
        var users = await run(usersApi.getAllUsers, {});
        users["m-okta"].blocked.should.equal(false);
    });

    it("clears the counters of every name on unblock", async function() {
        var output = await run(usersApi.resetTimeBan, {username: "jdoe"});
        output.should.equal(true);
        removed.should.eql([
            JSON.stringify(["login", "jdoe"]),
            JSON.stringify(["login", "jdoe@acme.com"]),
            JSON.stringify(["login", "john.doe@acme.com"])
        ]);
    });

    it("clears only the name sent when no member has it as username", async function() {
        var output = await run(usersApi.resetTimeBan, {username: "john.doe@acme.com"});
        output.should.equal(true);
        removed.should.eql([JSON.stringify(["login", "john.doe@acme.com"])]);
    });

    it("still clears the counters of the username when the members cannot be read", async function() {
        membersError = new Error("read failed");
        var output = await run(usersApi.resetTimeBan, {username: "jdoe"});
        output.should.equal(true);
        removed.should.eql([JSON.stringify(["login", "jdoe"])]);
    });
});
