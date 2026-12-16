var request = require('supertest');
require('should');
var testUtils = require("../testUtils");
request = request(testUtils.url);

describe('Clearing the CMS cache', function() {
    var API_KEY_ADMIN = "";
    var API_KEY_USER = "";
    var APP_ID = "";

    it('clears it for a global admin', function(done) {
        API_KEY_ADMIN = testUtils.get("API_KEY_ADMIN");
        API_KEY_USER = testUtils.get("API_KEY_USER");
        APP_ID = testUtils.get("APP_ID");
        request
            .get('/i/cms/clear?api_key=' + API_KEY_ADMIN + '&app_id=' + APP_ID)
            .expect(200)
            .end(function(err, res) {
                if (err) {
                    return done(err);
                }
                JSON.parse(res.text).should.have.property('result', 'CMS cache cleared');
                done();
            });
    });

    it('treats the entry id as a literal prefix', function(done) {
        request
            .get('/i/cms/clear?api_key=' + API_KEY_ADMIN + '&app_id=' + APP_ID + '&_id=' + encodeURIComponent('server-guides(['))
            .expect(200)
            .end(function(err, res) {
                if (err) {
                    return done(err);
                }
                JSON.parse(res.text).should.have.property('result', 'CMS cache cleared');
                done();
            });
    });

    it('refuses a member who is not a global admin', function(done) {
        request
            .get('/i/cms/clear?api_key=' + API_KEY_USER + '&app_id=' + APP_ID)
            .expect(401)
            .end(function(err, res) {
                if (err) {
                    return done(err);
                }
                JSON.parse(res.text).should.have.property('result', 'User does not have right');
                done();
            });
    });

    it('refuses a request without credentials', function(done) {
        request
            .get('/i/cms/clear')
            .expect(400)
            .end(function(err, res) {
                if (err) {
                    return done(err);
                }
                JSON.parse(res.text).should.have.property('result', 'Missing parameter "api_key" or "auth_token"');
                done();
            });
    });
});
