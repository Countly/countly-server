/**
 * Module contaning functions for basic user operations: login, logout, setup, settings
 * @module frontend/express/libs/members
 * @example
 * var plugins = require('../../plugins/pluginManager.js'); //need for db
 * var countlyDb = plugins.dbConnection(countlyConfig); //get db connection
 * var membersUtility = require("./libs/members.js");
 * membersUtility.db = countlyDB; //setting db before using any function
 *
 */

var authorize = require('./../../../api/utils/authorizer.js'); //for token validations
var common = require('./../../../api/utils/common.js');
var plugins = require('./../../../plugins/pluginManager.js');
var configs = require('./../config', 'dont-enclose');
var countlyMail = require('./../../../api/parts/mgmt/mail.js');
var url = require('url');
var crypto = require('crypto');
var argon2 = require('argon2');

/** @lends module:frontend/express/libs/members */
var membersUtility = { };
/**
 * `setup` callback error when the index that fences concurrent first-run setups
 * (setup_admin_unique) could not be confirmed, so no admin was created.
 */
membersUtility.SETUP_UNAVAILABLE = "Setup unavailable";
membersUtility.SETUP_ADMIN_INDEX_NAME = "setup_admin_unique";
//Helper functions
/**
 * @property {object} db - Data base connection. Needs to be set befoe callng any other function.
 */
membersUtility.db = null;
/**
 * @property {object} countlyConfig - countly configuration object
 */
membersUtility.countlyConfig = configs;
if (membersUtility.countlyConfig.web && membersUtility.countlyConfig.web.track === "all") {
    membersUtility.countlyConfig.web.track = null;
}

/**
 * @property {object} emptyPermission - empty crud permission
 */
membersUtility.emptyPermission = {
    "c": {},
    "r": {},
    "u": {},
    "d": {},
    "_": {
        "a": [],
        "u": [
            []
        ]
    }
};

/**
 * Is hashed string argon2?
 * @param {string} hashedStr | argon2 hashed string
 * @returns {boolean} return true if string hashed by argon2
 */
function isArgon2Hash(hashedStr) {
    return hashedStr && hashedStr.includes("$argon2");
}

/**
* Verify argon2 hash string
* @param {string} hashedStr - argon2 hashed string
* @param {string} str - string for verify
* @returns {promise} verify promise
**/
function verifyArgon2Hash(hashedStr, str) {
    return argon2.verify(hashedStr, str);
}

/**
* Create argon2 hash string
* @param {string} str - string to hash
* @returns {promise} hash promise
**/
function argon2Hash(str) {
    return argon2.hash(str);
}

/**
* Update user password to new sha512 hash
* @param {string} id - id of the user document
* @param {string} password - password to hash
* @param {object} countlyDb  - data base object
**/
function updateUserPasswordToArgon2(id, password, countlyDb) {
    countlyDb.collection('members').update({ _id: id}, { $set: { password: password}});
}

/**
* Create sha1 hash string
* @param {string} str - string to hash
* @param {boolean} addSalt - should salt be added
* @returns {string} hashed string
**/
function sha1Hash(str, addSalt) {
    var salt = (addSalt) ? new Date().getTime() : "";
    return crypto.createHmac('sha1', salt + "").update(str + "").digest('hex');
}

/**
* Create sha512 hash string
* @param {string} str - string to hash
* @param {boolean} addSalt - should salt be added
* @returns {string} hashed string
**/
function sha512Hash(str, addSalt) {
    var salt = (addSalt) ? new Date().getTime() : "";
    return crypto.createHmac('sha512', salt + "").update(str + "").digest('hex');
}

/**
 * Verify member for Argon2 Hash
 * @param {string} username | User name
 * @param {password} password | Password string
 * @param {object} countlyDb  - data base object
 * @param {Function} callback | Callback function
 */
function verifyMemberArgon2Hash(username, password, countlyDb, callback) {
    var emailVal = null;
    if (username && typeof username === 'string') {
        emailVal = username.toString().toLocaleLowerCase();
    }
    else {
        emailVal = username;
    }
    countlyDb.collection('members').findOne({$and: [{ $or: [ {"username": username}, {"email": emailVal}]}]}, (err, member) => {
        if (member) {
            if (isArgon2Hash(member.password)) {
                verifyArgon2Hash(member.password, password).then(match => {
                    if (match) {
                        callback(undefined, member);
                    }
                    else {
                        callback("Password is wrong!");
                    }
                }).catch(function() {
                    callback("Password is wrong!");
                });
            }
            else {
                var password_SHA1 = sha1Hash(password);
                var password_SHA5 = sha512Hash(password);

                if (member.password === password_SHA1 || member.password === password_SHA5) {
                    argon2Hash(password).then(password_ARGON2 => {
                        updateUserPasswordToArgon2(member._id, password_ARGON2, countlyDb);
                        callback(undefined, member);
                    }).catch(function() {
                        callback("Password is wrong!");
                    });
                }
                else {
                    callback("Password is wrong!");
                }
            }
        }
        else {
            callback("Username is wrong!");
        }
    });
}

/**
* Validate password based on configured settings
* @param {string} password - password to validatePassword
* @returns {vary} returns string if there is error, or false if everything is ok
**/
function validatePassword(password) {
    if (password.length < plugins.getConfig("security").password_min) {
        return "management-users.password.length";
    }
    if (plugins.getConfig("security").password_char && !/[A-Z]/.test(password)) {
        return "management-users.password.has-char";
    }
    if (plugins.getConfig("security").password_number && !/\d/.test(password)) {
        return "management-users.password.has-number";
    }
    if (plugins.getConfig("security").password_symbol && !/[^A-Za-z\d]/.test(password)) {
        return "management-users.password.has-special";
    }
    return false;
}
/**
 * Function gets session timeout in ms.
 * @param {object} req - requets object
 * @returns {integer} Session timeout in ms.
 */
var getSessionTimeoutInMs = function(req) {
    var myTimeoutValue = parseInt(plugins.getConfig("frontend", req.session && req.session.settings).session_timeout, 10) * 1000 * 60;
    //max value used by set timeout function
    if (myTimeoutValue > 2147483647) {
        myTimeoutValue = 1800000;
    }//30 minutes
    return myTimeoutValue;
};

/**
* Sets variables for logged in session
* @param {object} req - request object
* @param {object} member - member object
* @param {object} countlyDb  -data base reference
* @param {Function} callback - callback function, called after token and variables are set. Returns nothing.
**/
function setLoggedInVariables(req, member, countlyDb, callback) {
    req.session.uid = member._id;
    req.session.gadm = (member.global_admin === true);
    req.session.email = member.email;
    req.session.settings = member.settings;
    var reuse = true;
    if (req.session.temporary_token) {
        reuse = false;
    }
    if (req.licenseError) {
        req.session.licenseError = req.licenseError;
    }
    if (req.licenseNotification) {
        req.session.licenseNotification = req.licenseNotification;
    }

    authorize.save({
        db: countlyDb,
        multi: true,
        owner: req.session.uid,
        tryReuse: reuse,
        ttl: getSessionTimeoutInMs(req) / 1000,
        purpose: "LoggedInAuth",
        //the server is establishing an interactive session here, which is the one place login
        //permission originates; the token is unscoped, so it stays as capable as the session it is
        can_login: true,
        callback: function(err2, token) {
            if (err2) {
                console.log(err2);
            }
            if (token) {
                req.session.auth_token = token;
            }
            callback();
        }
    });
}

/** Clears all inforamtion about user from session parameters. Used when logging ut user.
* @param {object} req - request object
* @param {object} res - response object
*/
membersUtility.clearReqAndRes = function(req, res) {
    if (req.session) {
        req.session.uid = null;
        req.session.gadm = null;
        req.session.email = null;
        req.session.settings = null;
        res.clearCookie('uid');
        res.clearCookie('gadm');
        req.session.destroy(function() {});
    }
};

/**
* Verifies a user's credentials without logging in.
*
* @param {string} username - username or the email address of the user
* @param {string} password - password
* @param {Function} callback - callback function.  First parameter in callback function is member object if logging in is successful.
* @example
*   membersUtility.verifyCredentials(username, password, function(member) {
        if (member) {
            // logged in
        }
        else {
            // failed
        }
    });
**/
membersUtility.verifyCredentials = function(username, password, callback) {
    if (username && password) {
        username = (username + "").trim();

        var secret = membersUtility.countlyConfig.passwordSecret || "";
        password = password + secret;

        verifyMemberArgon2Hash(username, password, membersUtility.db, (err, member) => {
            if (member) {
                callback(member);
            }
            else {
                callback(undefined);
            }
        });
    }
    else {
        callback(undefined);
    }
};

/**
* Tries to log in user based passed userame and password. Calls "plugins"
* methods to notify successful and unsucessful logging in attempts. If
* successful, sets all session variables and auth token. Passes the member
* object to the callback if retrieved succesfully, but not necessarily logged
* in succesfully i.e. a member object will still be returned even if the member
* was locked. Also passes a boolean parameter to the callback indicating if the
* login was succesful.
*
* @param {object} req - request object
* @param {string} req.body.username - username
* @param {string} req.body.password - password
* @param {object} res - response object
* @param {Function} callback - callback function. First parameter in callback
* function is member object, if it could be retrieved succesfully. Second
* parameter is a boolean that is true when logged in succesfully.
* @example
*   membersUtility.login(req, res, function(member) {
        if(member) {
            // logged in
        }
        else {
            // failed
        }
    });
**/

membersUtility.login = function(req, res, callback) {
    membersUtility.verifyCredentials(req.body.username, req.body.password, (member) => {
        if (member === undefined || member.locked) {
            plugins.callMethod("loginFailed", {req: req, data: req.body});
            callback(member, false);
        }
        else {
            plugins.callMethod("loginSuccessful", {req: req, data: member});

            req.session.regenerate(function() {

                // will have a new session here
                var update = {last_login: Math.round(new Date().getTime() / 1000)};
                if (typeof member.password_changed === "undefined") {
                    update.password_changed = Math.round(new Date().getTime() / 1000);
                }
                if (req.body.lang && req.body.lang !== member.lang) {
                    update.lang = req.body.lang;
                }

                membersUtility.db.collection('members').update({_id: member._id}, {$set: update}, function() {});

                if (parseInt(plugins.getConfig("frontend", member.settings).session_timeout, 10)) {
                    req.session.expires = Date.now() + parseInt(plugins.getConfig("frontend", member.settings).session_timeout, 10) * 1000 * 60;
                }
                if (member.upgrade) {
                    res.set({
                        'Cache-Control': 'no-cache, private, no-store, must-revalidate, max-stale=0, post-check=0, pre-check=0',
                        'Expires': '0',
                        'Pragma': 'no-cache'
                    });
                }

                setLoggedInVariables(req, member, membersUtility.db, function() {
                    callback(member, true);
                });
            });
        }
    });
};

/**
* Tries to log in user without verification for external authentication.
* Similar behavior as the membersUtility.login just bypass the verification
* as the user is already authenticated by external authentication mechanism
* such as Active Directory, Azure AD or Ldap
*
* @param {object} req - request object
* @param {string} req.body.username - username
* @param {object} res - response object
* @param {Function} callback - callback function. First parameter in callback
* function is member object, if it could be retrieved succesfully. Second
* parameter is a boolean that is true when logged in succesfully.
* @param {object=} memberId - _id of the member to log in, when the caller knows
* it. Usernames are not unique, so without it the member found by
* req.body.username can be another one with the same username.
* @example
*   membersUtility.loginWithExternalAuthentication(req, res, function(member) {
        if(member) {
            // logged in
        }
        else {
            // failed
        }
    });
**/

membersUtility.loginWithExternalAuthentication = function(req, res, callback, memberId) {
    if (!req.body || !req.body.username) {
        callback(undefined);
    }

    var username = (req.body.username + "").trim();
    var query = memberId ? {_id: memberId} : {username};

    membersUtility.db.collection('members').findOne(query, (err, member) => {
        if (!member || member.locked) {
            plugins.callMethod("loginFailed", {req: req, data: req.body});
            callback(member, false);
        }
        else {
            plugins.callMethod("loginSuccessful", {req: req, data: member});

            req.session.regenerate(function() {

                // will have a new session here
                var update = {last_login: Math.round(new Date().getTime() / 1000)};

                if (req.body.lang && req.body.lang !== member.lang) {
                    update.lang = req.body.lang;
                }

                membersUtility.db.collection('members').update({_id: member._id}, {$set: update}, function() {});

                if (parseInt(plugins.getConfig("frontend", member.settings).session_timeout, 10)) {
                    req.session.expires = Date.now() + parseInt(plugins.getConfig("frontend", member.settings).session_timeout, 10) * 1000 * 60;
                }
                if (member.upgrade) {
                    res.set({
                        'Cache-Control': 'no-cache, private, no-store, must-revalidate, max-stale=0, post-check=0, pre-check=0',
                        'Expires': '0',
                        'Pragma': 'no-cache'
                    });
                }

                setLoggedInVariables(req, member, membersUtility.db, function() {
                    req.session.settings = member.settings;
                    callback(member, true);
                });
            });
        }
    });
};

/**
* Removes all other active sessions for user
* @param {string} userId - id of the user for which to remove sessions
* @param {string} my_token - current auth token
* @param {string} my_session - current session id
* @param {object} countlyDb  -data base reference
* @param {boolean=} passwordChanged - the password changed: revoke every token the member owns, of any purpose, instead of only the dashboard login tokens
* @returns {Promise} resolves once the tokens are revoked
**/
function killOtherSessionsForUser(userId, my_token, my_session, countlyDb, passwordChanged) {
    userId = userId + "";
    countlyDb.collection('sessions_').find({"session": { $regex: userId }}).toArray(function(err, sessions) {
        var delete_us = [];
        if (sessions) {
            for (var i = 0; i < sessions.length; i++) {
                var parsed_data = "";
                try {
                    parsed_data = JSON.parse(sessions[i].session);
                }
                catch (error) {
                    console.log(error);
                }

                if ((!my_session || sessions[i]._id !== my_session) && parsed_data && (parsed_data.uid + "") === userId) {
                    delete_us.push(sessions[i]._id);
                }
            }
            if (delete_us.length > 0) {
                countlyDb.collection('sessions_').remove({'_id': {$in: delete_us}});
            }
        }
    });
    return authorize.revokeMemberTokens({
        db: countlyDb,
        owner: userId,
        purpose: passwordChanged ? undefined : "LoggedInAuth",
        keepToken: my_token || undefined
    }).catch(function(err) {
        console.log("Revoking tokens of member " + userId + " failed", err);
    });
}

/**
* Logins user with token
* @param {object} req - request object
* @param {Function} callback - callback function
**/
membersUtility.loginWithToken = function(req, callback) {
    var token = req.params.token;
    var pathUrl = req.url.replace(membersUtility.countlyConfig.path, "");
    var urlParts = url.parse(pathUrl, true);
    var fullPath = urlParts.pathname;

    authorize.verify_return({
        db: membersUtility.db,
        token: token,
        req_path: fullPath,
        return_data: true,
        callback: function(valid) {
            if (!valid) {
                plugins.callMethod("tokenLoginFailed", {req: req, data: {token: token}});
                return callback(undefined);
            }

            // Redeeming a token here grants the owner's full dashboard session, so it is allowed
            // only for a token that explicitly carries login permission. can_login is set by the
            // server where a session is established or propagated (setLoggedInVariables, the
            // renderer, the ban-warning mail, OIDC), and by /i/token/create only when the creating
            // credential already holds it and the child is not narrowed. Purpose is a description,
            // not a capability: it used to be the gate here while being freely settable at create
            // time, which is what let a scoped token forge its way into a full session.
            var canLogin = valid.can_login === true;
            if (!canLogin && typeof valid.can_login === "undefined") {
                // Tokens minted before this model have no can_login field. Honour the ones that
                // were legitimately redeemable then - a login purpose and no restriction at all -
                // so live sessions and existing login-token integrations keep working. Scoped
                // legacy tokens stay locked out.
                var isLoginScopeRestricted = function(scope) {
                    return !(scope === undefined || scope === null || scope === "" || (Array.isArray(scope) && scope.length === 0));
                };
                var legacyLoginPurposes = ["LoggedInAuth", "LoginAuthToken"];
                canLogin = legacyLoginPurposes.indexOf(valid.purpose) !== -1 && !isLoginScopeRestricted(valid.app) && !isLoginScopeRestricted(valid.endpoint) && !valid.token_permission;
            }
            if (!canLogin) {
                plugins.callMethod("tokenLoginFailed", {req: req, data: {token: token, token_owner: valid.owner, reason: "no_login_permission"}});
                return callback(undefined);
            }

            membersUtility.db.collection('members').findOne({"_id": membersUtility.db.ObjectID(valid.owner)}, function(err, member) {
                if (err || !member) {
                    plugins.callMethod("tokenLoginFailed", {req: req, data: {token: token, token_owner: valid.owner}});
                    callback(undefined);
                }
                else if (member.locked) {
                    plugins.callMethod("tokenLoginFailed", {req: req, data: {token: token, token_owner: valid.owner, reason: "locked"}});
                    callback(undefined);
                }
                else {
                    plugins.callMethod("tokenLoginSuccessful", {req: req, data: {username: member.username}});

                    // Regenerate the session id before binding the new identity to it.
                    // Without this, an attacker who knows a valid token can fixate the
                    // victim's session id by getting them to GET /login/token/:token —
                    // the victim's pre-attack session id then becomes the authenticated
                    // session. The password login flow above (line ~329) already does
                    // this; the token flow was missing it.
                    //
                    // If regenerate fails (e.g. session store error), abort the login
                    // rather than fall through to setLoggedInVariables on the existing
                    // (pre-auth) session id — silently continuing would re-introduce
                    // the fixation primitive this commit closes.
                    req.session.regenerate(function(regenErr) {
                        if (regenErr) {
                            console.log("Session regenerate failed during token login", regenErr);
                            plugins.callMethod("tokenLoginFailed", {req: req, data: {token: token, token_owner: valid.owner, reason: "session_regenerate_failed"}});
                            return callback(undefined);
                        }
                        if (valid.temporary) {
                            req.session.temporary_token = true;
                        }
                        setLoggedInVariables(req, member, membersUtility.db, function() {
                            req.session.settings = member.settings;
                            callback(member);
                        });
                    });
                }
            });
        }
    });
};



/**
* Logs out user  -  clears session info for request and response object
* @param {object} req - request object
* @param {object} res - response object
**/
membersUtility.logout = function(req, res) {
    if (req.session) {
        if (req.session.uid && req.session.email) {
            plugins.callMethod("userLogout", {req: req, data: {uid: req.session.uid, email: req.session.email, query: req.query}});
        }
        if (req.session.auth_token) {
            membersUtility.db.collection("auth_tokens").remove({_id: req.session.auth_token});

            //louout also other users logged in with same credentials
            if (!req.session.temporary_token) {
                killOtherSessionsForUser(req.session.uid, null, null, membersUtility.db);
            }
            req.session.auth_token = null;
        }
        membersUtility.clearReqAndRes(req, res);
    }
};

/**
 * Function to extend user session. Changes time when session expires and also extends token(if passed).
 * @param {object} req - request object
 * @param {string} req.session.auth_token - auth token
*/
membersUtility.extendSession = function(req) {
    req.session.expires = Date.now() + getSessionTimeoutInMs(req);
    if (req.session.auth_token) {
        var ChangeTime = getSessionTimeoutInMs(req);
        if (ChangeTime > 0) {
            authorize.extend_token({token: req.session.auth_token, db: membersUtility.db, extendTill: Date.now() + ChangeTime}, function(err) {
                if (err) {
                    console.log(err);
                }
            });
        }
        else { //changed to not expire
            authorize.extend_token({token: req.session.auth_token, db: membersUtility.db, extendBy: 0}, function(err) {
                if (err) {
                    console.log(err);
                }
            });
        }
    }
};

/**
 * Sets up first user in Countly(if there is none). Req object is used to get mandatory variables from req.body and also there are variables set to have logged in session for new user.
 * @param {object} req - request object
 * @param {string} req.body.full_name - Full name. Mandatory.
 * @param {string} req.body.username - Username. Mandatory.
 * @param {string} req.body.password  - Password. Mandatory.
 * @param {string} req.body.email  - E-mail. Mandatory.
 * @param {Function} callback  - Function with one return value - error (if there is one)
 * @example
 *   membersUtility.setup(req, res, countlyConfig, function(error) {
 *      if(error) {
 *          //there is error while setting up user
 *          // error === "Wrong request parameters" - not all mandatory parameters passed or there was error during creating user
 *         // error === "User exists" - There is already at least one user.
 *           // error === "....." - mongo error while getting user count.
 *      }
 *      else {
 *          //Success
 *      }
 *  });
**/

/**
 * Create the index that lets only one first-run setup admin exist.
 *
 * Setup counts members, hashes the password, then inserts, so two concurrent
 * setups could both pass the count. The member setup creates is marked with
 * `setup_admin: true`, and this unique partial index lets only one such document
 * exist: the second insert fails with a duplicate key. Partial, so members created
 * any other way are not in it and the build cannot fail on existing data.
 *
 * Never throws; safe to call on every boot and before every setup.
 * @param {object} db - open database
 * @returns {Promise<boolean>} true when the index is in place
 */
membersUtility.ensureSetupAdminIndex = async function(db) {
    try {
        await db.collection('members').createIndex(
            {"setup_admin": 1},
            {
                name: membersUtility.SETUP_ADMIN_INDEX_NAME,
                unique: true,
                partialFilterExpression: {"setup_admin": true}
            }
        );
        return true;
    }
    catch (err) {
        console.log("members: could not create the " + membersUtility.SETUP_ADMIN_INDEX_NAME + " index; first-run setup is refused until it exists", (err && err.message) || err);
        return false;
    }
};

membersUtility.setup = function(req, callback) {
    membersUtility.db.collection('members').count(function(err, memberCount) {
        if (!err && memberCount === 0) {
            //check password
            const argProps = {
                'full_name': {
                    'required': true,
                    'type': 'String'
                },
                'username': {
                    'required': true,
                    'type': 'String'
                },
                'password': {
                    'required': true,
                    'type': 'String',
                    'min-length': plugins.getConfig("security").password_min,
                    'has-number': plugins.getConfig("security").password_number,
                    'has-upchar': plugins.getConfig("security").password_char,
                    'has-special': plugins.getConfig("security").password_symbol
                },
                'email': {
                    'required': true,
                    'type': 'String'
                },
            };
            var memberCreateValidation = common.validateArgs(req.body, argProps, true);

            if (!(req.body = memberCreateValidation.obj)) {
                callback({
                    message: memberCreateValidation.errors,
                    passMinLen: plugins.getConfig("security").password_min,
                });
                return;
            }
            var secret = membersUtility.countlyConfig.passwordSecret || "";
            argon2Hash(req.body.password + secret).then(password => {
                req.body.email = (req.body.email + "").trim();
                req.body.username = (req.body.username + "").trim();
                var doc = {
                    "full_name": req.body.full_name,
                    "username": req.body.username,
                    "password": password,
                    "email": req.body.email,
                    "global_admin": true,
                    // Unique partial index (ensureSetupAdminIndex): only one
                    // setup-created admin can exist, so a concurrent setup fails.
                    "setup_admin": true,
                    created_at: Math.floor(((new Date()).getTime()) / 1000),
                    password_changed: Math.floor(((new Date()).getTime()) / 1000),
                    permission: membersUtility.emptyPermission
                };
                if (req.body.lang) {
                    doc.lang = req.body.lang;
                }
                crypto.randomBytes(48, function(errorBuff, buffer) {
                    doc.api_key = common.md5Hash(buffer.toString('hex') + Math.random());
                    // The marker only fences concurrent setups while its unique
                    // index exists. Confirm it before inserting (a no-op when it
                    // is already there); without it, refuse rather than run unguarded.
                    membersUtility.ensureSetupAdminIndex(membersUtility.db).then(function(indexReady) {
                        if (!indexReady) {
                            callback(membersUtility.SETUP_UNAVAILABLE);
                            return;
                        }
                        membersUtility.db.collection('members').insert(doc, {safe: true}, function(err2, member) {
                            if (err2 && err2.code === 11000) {
                                // Another setup won the race (duplicate key on
                                // setup_admin or email); same answer as a count > 0.
                                callback("User exists");
                                return;
                            }
                            if (err2 || !member) {
                                callback(err2 || "Setup failed");
                                return;
                            }
                            member = member.ops;
                            setLoggedInVariables(req, member[0], membersUtility.db, function() {
                                req.session.install = true;
                                callback();
                            });
                        });
                    });
                });
            }).catch(function() {
                callback("Wrong request parameters");
            });
        }
        else if (err) {
            callback(err);
        }
        else {
            callback("User exists");
        }
    });
};

/**
 * Function validates if email is not used by any other member.
 * @param {string} email - mandatory. E-mail to check
 * @param {Function} callback -  function with one return value. Returns true if email is not used, false if taken.
 * @example
 * membersUtility.checkEmail(email, function(isFree) {
 *      if(isFree ===true) {
 *          //email is not taken
 *      }
 * });
 *
 *
*/
membersUtility.checkEmail = function(email, callback) {
    email = (email + "").trim();
    membersUtility.db.collection('members').findOne({email: email}, function(err, member) {
        if (member || err) {
            callback(false);
        }
        else {
            callback(true);
        }
    });
};

/**
 * Function validates if username is not used by any other member.
 * @param {string} username - mandatory. Username to check.
 * @param {Function} callback -  function with one return value. Returns true if username is free, false if taken.
 * @example
 * membersUtility.checkUsername(username, function(isFree) {
 *      if(isFree ===true) {
 *          //username is not taken
 *      }
 * });
 *
 *
*/
membersUtility.checkUsername = function(username, callback) {
    username = (username + "").trim();
    membersUtility.db.collection('members').findOne({username: username}, function(err, member) {
        if (member || err) {
            callback(false);
        }
        else {
            callback(true);
        }
    });
};

/**
 * Sends user password reseting information to given e-mail.
 * @param {object} req - request object.
 * @param {string} req.body.email - mandatory. User email.
 * @param {string} req.body.lang - optional. Language.(default "en"  - english)
 * @param {Function} callback  - function with one return value. Returns member object if successful.
 * @example
 * membersUtility.forgot(req, function(member) {
 *      if(member) {
 *         //member found
 *      }
 *      else {
 *         //e-mail not passed or user with this e-mail not found
 *      }
 * });
*/
membersUtility.forgot = function(req, callback) {
    if (!req || !req.body || !req.body.email) {
        callback(undefined); //to be sure email is passed
    }
    else {
        var email = (req.body.email + "").trim();
        membersUtility.db.collection('members').findOne({"email": email}, function(err, member) {
            if (member) {
                var timestamp = Math.round(new Date().getTime() / 1000),
                    prid = crypto.randomBytes(32).toString('hex');
                member.lang = member.lang || req.body.lang || "en";
                membersUtility.db.collection('password_reset').insert({"prid": prid, "user_id": member._id, "timestamp": timestamp}, {safe: true}, function() {
                    countlyMail.sendPasswordResetInfo(member, prid);
                    plugins.callMethod("passwordRequest", {req: req, data: req.body}); //used in systemlogs
                    callback(member);
                });
            }
            else {
                callback(undefined);
            }
        });
    }
};
/**
 * Resets user password
 * @param {object} req - request object
 * @param {string} req.body.password - mandatory. new password.
 * @param {string} req.body.again - mandatory.
 * @param {string} req.body.prid - mandatory. Password reset id.
 * @param {Function} callback - function with one two return values. First one is password validation error(false if no error) and second one is member object if reset is sucessful.
*/
membersUtility.reset = function(req, callback) {
    var result = validatePassword(req.body.password);
    if (result === false) {
        if (req.body.password && req.body.again && req.body.prid) {
            req.body.prid += "";
            var secret = membersUtility.countlyConfig.passwordSecret || "";
            argon2Hash(req.body.password + secret).then(async password => {
                //take the link before using it: two submissions of one link can no longer both set a password
                var claim = await membersUtility.db.collection('password_reset').findOneAndDelete({ prid: req.body.prid });
                var passwordReset = claim && Object.prototype.hasOwnProperty.call(claim, "value") ? claim.value : claim;
                if (!passwordReset || !passwordReset.user_id) {
                    callback(false, undefined);
                    return;
                }
                //enforce the same 10 minute expiry the reset page checks; the
                //password change endpoint previously did not, so an expired
                //(e.g. leaked/old) reset link stayed usable indefinitely
                var nowTs = Math.round(new Date().getTime() / 1000);
                if (nowTs > (passwordReset.timestamp + 600)) {
                    callback(false, undefined);
                    return;
                }
                membersUtility.db.collection('members').findAndModify({ _id: passwordReset.user_id }, {}, { '$set': { "password": password } }, function(err2, member) {
                    if (err2) {
                        //the password was not set: give the link back so it can be used again
                        membersUtility.db.collection('password_reset').insertOne(passwordReset).catch(function() {}).then(function() {
                            callback(false, undefined);
                        });
                        return;
                    }
                    member = member && member.ok ? member.value : null;
                    //answer once the old sessions and tokens are gone
                    killOtherSessionsForUser(passwordReset.user_id + "", null, null, membersUtility.db, true).then(function() {
                        plugins.callMethod("passwordReset", { req: req, data: member }); //only req, used for systemolgs
                        callback(false, member);
                    });
                });
            }).catch(function() {
                callback(false, undefined);
            });
        }
        else {
            callback(false, undefined);
        }
    }
    else {
        callback(result, undefined);
    }
};

/**
 * Saves changed user settings
 * @param {object} req - request object
 * @param {string} req.body.username - mandatory - username (current or new one to chacge to)
 * @param {string} req.body.api_key - mandatory. User API KEY (current or the one to change to)
 * @param {string} req.body.old_pwd  - Old password. Optional. Passed if changing password.
 * @param {string} req.body.new_pwd  - New password. Optional. Passed if changing password.
 * @param {Function} callback  - function with two return values. First one is true - if successful (false if not sucessful) and the second one - error message(in some cases).
*/
membersUtility.settings = function(req, callback) {
    var updatedUser = {};
    if (req.body.username && req.body.api_key) {
        if (req.body.api_key.length !== 32) {
            callback(false, "user-settings.api-key-length");
            return;
        }
        if (!req.body.api_key.match(/^[0-9a-zA-Z]+([0-9]+)([a-zA-Z]+)[0-9a-zA-Z]+$/)) {
            callback(false, "user-settings.api-key-restrict");
            return;
        }

        req.body.full_name = (req.body.full_name + "").trim();
        req.body.username = (req.body.username + "").trim();
        if (req.body.username === "") {
            callback(false, "management-users.username-required");
            return;
        }
        if (req.body.member_image && req.body.member_image !== "delete") {
            updatedUser.member_image = req.body.member_image;
        }
        if (req.body.member_image === "delete") {
            updatedUser.member_image = "";
        }
        updatedUser.full_name = req.body.full_name;
        updatedUser.username = req.body.username;
        updatedUser.api_key = req.body.api_key;
        if (req.body.lang) {
            updatedUser.lang = req.body.lang;
        }
        var change = JSON.parse(JSON.stringify(updatedUser));
        membersUtility.db.collection('members').findOne({"_id": membersUtility.db.ObjectID(req.session.uid + "")}, function(err, member) {
            if (err || !member) {
                callback(false);
                return;
            }
            membersUtility.db.collection('members').findOne({username: req.body.username}, async function(err2, user) {
                if (err) {
                    callback(false);
                    return;
                }
                member.change = change;
                // A member can already share their username with another one (an external sign-in
                // does not check that it is free), and must still be able to save other settings.
                var usernameChanged = member.username !== req.body.username;
                if ((usernameChanged && user && user._id + "" !== req.session.uid + "") || err2) {
                    callback(false, "username-exists");
                }
                else {
                    var secret = membersUtility.countlyConfig.passwordSecret || "";
                    req.body.new_pwd = req.body.new_pwd + secret;
                    if (req.body.old_pwd && req.body.old_pwd.length) {
                        if (isArgon2Hash(member.password)) {
                            var match;
                            try {
                                match = await verifyArgon2Hash(member.password, req.body.old_pwd);
                            }
                            catch {
                                match = null;
                            }
                            if (!match) {
                                return callback(false, "user-settings.old-password-not-match");
                            }
                        }
                        else {
                            var password_SHA1 = sha1Hash(req.body.old_pwd);
                            var password_SHA5 = sha512Hash(req.body.old_pwd);

                            if (member.password === password_SHA1 || member.password === password_SHA5) {
                                argon2Hash(req.body.old_pwd).then(password_ARGON2 => {
                                    updateUserPasswordToArgon2(member._id, password_ARGON2, membersUtility.db);
                                }).catch(function() {
                                    console.log("Problem updating password");
                                });
                            }
                            else {
                                return callback(false, "user-settings.old-password-not-match");
                            }
                        }

                        member.change.password = true;
                        try {
                            var newPassword_SHA5 = sha512Hash(req.body.new_pwd),
                                newPassword_ARGON2 = await argon2Hash(req.body.new_pwd);
                        }
                        catch {
                            callback(false);
                            return;
                        }

                        let isUsedBefore = false;
                        if (plugins.getConfig('security').password_rotation > 0) {
                            // Check if used before
                            const promises = [];
                            const passwordHistory = member.password_history || [];

                            for (let i = 0; i < passwordHistory.length; i++) {
                                const oldPassword = passwordHistory[i];
                                if (isArgon2Hash(oldPassword)) {
                                    promises.push(verifyArgon2Hash(oldPassword, req.body.new_pwd));
                                }
                                else if (oldPassword === newPassword_SHA5) {
                                    isUsedBefore = true;
                                    break;
                                }
                            }

                            if (!isUsedBefore && promises.length > 0) {
                                try {
                                    const promiseResults = await Promise.all(promises);
                                    isUsedBefore = promiseResults.some(x => x === true);
                                }
                                catch {
                                    callback(false);
                                    return;
                                }
                            }
                        }

                        if (req.body.new_pwd !== req.body.old_pwd && !isUsedBefore) {
                            var passRes = validatePassword(req.body.new_pwd);
                            if (passRes === false) {
                                updatedUser.password = newPassword_ARGON2;
                                updatedUser.password_changed = Math.round(new Date().getTime() / 1000);
                                membersUtility.db.collection('members').update({"_id": membersUtility.db.ObjectID(req.session.uid + "")}, {'$set': updatedUser, $push: {password_history: {$each: [newPassword_ARGON2], $slice: -parseInt(plugins.getConfig('security').password_rotation)}}}, {safe: true}, function(err3, result) {
                                    if (result && result.result && result.result.ok && result.result.nModified > 0 && !err3) {
                                        //keeps this session and its token, revokes every other one
                                        killOtherSessionsForUser(req.session.uid, req.session.auth_token, req.sessionID, membersUtility.db, true).then(function() {
                                            plugins.callMethod("userSettings", {req: req, data: member});
                                            callback(true, updatedUser.password_changed + "");
                                        });
                                    }
                                    else {
                                        callback(false, "user-settings.old-password-not-match");
                                        return;
                                    }
                                });
                            }
                            else {
                                callback(false, passRes);
                            }
                        }
                        else {
                            callback(false, "user-settings.password-not-old");
                        }
                    }
                    else {
                        membersUtility.db.collection('members').update({"_id": membersUtility.db.ObjectID(req.session.uid + "")}, {'$set': updatedUser}, {safe: true}, function(err3, result) {
                            if (result && !err3) {
                                plugins.callMethod("userSettings", {req: req, data: member});
                                callback(true);
                            }
                            else {
                                callback(false);
                            }
                        });
                    }
                }
            });
        });
    }
    else {
        callback(false);
        return;
    }
};

/**
 * Searches for a user with the given username/email. Useful for the input from the login prompt.
 * @param {string} input - username or the email address of the user we are looking for
 * @param {Function} callback - function with one parameter, the member object if a user is found, undefined otherwise
*/
membersUtility.findByUsernameOrEmail = function(input, callback) {
    input = (input + "").trim();
    membersUtility.db.collection('members').findOne({$or: [{username: input}, {email: input}]}, function(err, member) {
        if (err) {
            console.log(`Database error searching for user: ${err}`);
        }
        callback(member);
    });
};

/**
 * Find Members
 * @param {Object} query query
 * @returns {Object[]} list of members
*/
membersUtility.findMembers = async function(query = {}) {
    return new Promise((resolve, reject) => {
        this.db.collection('members').find(query).toArray((err, members) => {
            if (err) {
                reject(err);
            }
            else {
                resolve(members);
            }
        });
    });
};

/**
 * Update Member
 * @param {Object} query query
 * @param {Object} data data to update
 * @param {boolean} upsert upsert
 * @returns {Object} list of members
*/
membersUtility.updateMember = async function(query = {}, data = {}, upsert = true) {
    return new Promise((resolve, reject) => {
        try {
            var copy = JSON.parse(JSON.stringify(data));
        }
        catch (ex) {
            return reject(ex);
        }

        this.db.collection('members').update(query, { $set: copy }, { upsert }, (err) => {
            if (err) {
                reject(err);
            }
            else {
                resolve(data);
            }
        });
    });
};

/**
 * Remove Members
 * @param {Object} query query
 * @returns {Object[]} list of members
*/
membersUtility.removeMembers = async function(query = {}) {
    return new Promise((resolve, reject) => {
        if (!Object.keys(query).length) {
            return reject('Invalid query to remove members');
        }

        this.db.collection('members').remove(query, (err, response) => {
            if (err) {
                reject(err);
            }
            else {
                resolve(response);
            }
        });
    });
};

/**
 * Create User for external authentication provider
 * @method createMember
 * @param {Object} data user data
 * @param {string} provider auth provider
 * @param {boolean} deleteDuplicate delete duplicate
 * @returns {Promise<any>} created or updated user data
*/
membersUtility.createMember = async function(data, provider = '', deleteDuplicate = false) {
    let user = {};
    if (!data || !Object.keys(data).length) {
        throw new Error('Invalid user data provided');
    }
    user.provider_id = data._id || data.id || data.sub || data.username;
    user.email = data.email || '';
    user.username = data.username || data.email;
    user.full_name = data.full_name || data.name || `${data.firstName} ${data.lastName}` || "";
    user.global_admin = data.global_admin || false;
    user.locked = (typeof data.locked !== "undefined") ? data.locked : false;
    user.provider = provider;

    // can be deprecated after all data migrated to provider property
    user.isAD = (provider === 'ad' || provider === 'azure');
    user.isCognito = provider === 'cognito';

    const query = user.email
        ? {
            $or: [
                { provider_id: user.provider_id },
                { email: user.email }
            ]
        }
        : { provider_id: user.provider_id };
    const existingMembers = await membersUtility.findMembers(query);

    if (existingMembers.length === 0) {
        user.created_at = data.created_at || Math.floor(((new Date()).getTime()) / 1000);
    }

    user.admin_of = data.admin_of || [];
    user.user_of = data.user_of || [];
    user.restrict = data.restrict || [];
    user.app_restrict = data.app_restrict || {};
    user.permission = data.permission || membersUtility.emptyPermission;

    if (data.admin_of && data.admin_of.length) {
        user.user_of = [...new Set([...data.admin_of, ...data.user_of])];
    }

    if (data.group_id && data.group_id.length) {
        user.group_id = data.group_id;
    }

    // legacy rbac
    if (data.marketing_of && data.marketing_of.length) {
        user.admin_of.push(...data.marketing_of);
    }

    if (existingMembers.length === 0 || !existingMembers[0].api_key) {
        const buffer = crypto.randomBytes(48);
        user.api_key = data.api_key || common.md5Hash(buffer.toString('hex') + Math.random());
        user.password = data.password || common.md5Hash(data.api_key);

    }

    // push approver permission
    user.approver = !!data.approver;
    user.approver_bypass = !!data.approver_bypass;

    // journey approver permission
    user.journey_approver = !!data.journey_approver;
    user.journey_approver_bypass = !!data.journey_approver_bypass;

    // An Active Directory member's provider_id is the name they typed at sign-in,
    // their account name or their userPrincipalName. The other name is not another
    // account, so the member is updated in place and keeps their _id and api_key.
    const sameADMember = provider === 'ad' && existingMembers.length === 1 && existingMembers[0].provider === 'ad';

    try {
        if (deleteDuplicate && !sameADMember && (existingMembers.length >= 2 || (existingMembers.length === 1 && existingMembers[0].provider_id !== user.provider_id))) {
            await membersUtility.removeMembers(query);
        }

        const memberData = await membersUtility.updateMember(query, user, true);

        return memberData;
    }
    catch (error) {
        console.error(`create member error ${provider} ${error.message}`, error);
        throw new Error(error, { cause: error });
    }
};

/**
 * Merge permission objects
 * @method mergePermissions
 * @param {object} current - current permission object
 * @param {object} addition - permission object to merge
 */
membersUtility.mergePermissions = (current, addition) => {
    var crud = {"c": true, "r": true, "u": true, "d": true};
    for (var p in addition) {
        //permission does not exist yet, just copy it
        if (!current[p]) {
            current[p] = addition[p];
        }
        else if (crud[p]) {
            //iterating through the apps
            if (addition[p]) {
                if (!current[p]) {
                    current[p] = {};
                }
                for (var app in addition[p]) {
                    if (addition[p][app]) {
                        if (!current[p][app]) {
                            current[p][app] = {};
                        }
                        if (addition[p][app].all) {
                            current[p][app].all = true;
                        }
                        if (addition[p][app].allowed) {
                            current[p][app].allowed = current[p][app].allowed || {};
                            for (var feat in addition[p][app].allowed) {
                                if (addition[p][app].allowed[feat]) {
                                    current[p][app].allowed[feat] = true;
                                }
                                else if (typeof current[p][app].allowed[feat] === "undefined") {
                                    current[p][app].allowed[feat] = addition[p][app].allowed[feat];
                                }
                            }
                        }
                    }
                }
            }
        }
        else if (p === "_") {
            //merge admin by merging arrays
            if (addition[p].a) {
                if (!current[p].a) {
                    current[p].a = [];
                }
                current[p].a = [...(new Set([...current[p].a, ...addition[p].a]))];
            }
            if (addition[p].u) {
                if (!current[p].u) {
                    current[p].u = [];
                }
                current[p].u = [...(new Set([...current[p].u, ...addition[p].u]))];
            }
        }
    }
};

membersUtility.killOtherSessionsForUser = killOtherSessionsForUser;

module.exports = membersUtility;
