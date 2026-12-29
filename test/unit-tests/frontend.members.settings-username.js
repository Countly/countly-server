var should = require("should");
var membersUtility = require("../../frontend/express/libs/members.js");

// Usernames are not unique: an external sign-in (Active Directory, LDAP, ...) stores the name the
// directory gives, which another member can already have. Saving the account settings checks that
// the username is free only when it changes, so both members can still save theirs.

var API_KEY = "abcdef1234567890abcdef1234567890";

describe("membersUtility.settings when another member has the same username", function() {
    var savedDb;
    var members;

    beforeEach(function() {
        savedDb = membersUtility.db;
        members = [
            {_id: "m-local", username: "jdoe", full_name: "Local Doe"},
            {_id: "m-directory", username: "jdoe", full_name: "John Doe"},
            {_id: "m-other", username: "other", full_name: "Other"}
        ];
        membersUtility.db = {
            ObjectID: function(id) {
                return id;
            },
            collection: function() {
                return {
                    findOne: function(query, callback) {
                        callback(null, members.find(function(member) {
                            return query._id ? member._id === query._id : member.username === query.username;
                        }) || null);
                    },
                    update: function(query, update, options, callback) {
                        Object.assign(members.find(function(member) {
                            return member._id === query._id;
                        }), update.$set);
                        callback(null, {result: {ok: 1, nModified: 1}});
                    }
                };
            }
        };
    });

    afterEach(function() {
        membersUtility.db = savedDb;
    });

    /**
     * Save a member's settings
     * @param {string} uid - the id of the member signed in
     * @param {string} username - the username sent
     * @returns {Promise<object>} the result and message the callback got
     */
    function save(uid, username) {
        return new Promise(function(resolve) {
            membersUtility.settings({session: {uid: uid}, body: {username: username, api_key: API_KEY, full_name: "New Name"}}, function(result, message) {
                resolve({result: result, message: message});
            });
        });
    }

    it("saves the settings of the member who keeps the shared username", async function() {
        var saved = await save("m-directory", "jdoe");
        saved.result.should.equal(true);
        should(saved.message).equal(undefined);
        members[1].full_name.should.equal("New Name");
        members[0].full_name.should.equal("Local Doe");
    });

    it("still refuses to change to a username another member has", async function() {
        var saved = await save("m-other", "jdoe");
        saved.result.should.equal(false);
        saved.message.should.equal("username-exists");
        members[2].username.should.equal("other");
        members[2].full_name.should.equal("Other");
    });

    it("changes to a username nobody has", async function() {
        var saved = await save("m-directory", "john");
        saved.result.should.equal(true);
        members[1].username.should.equal("john");
    });
});
