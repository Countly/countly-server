var request = require('supertest');
var should = require('should');
var testUtils = require('../../../test/testUtils');

request = request(testUtils.url);

// /i/data-manager/event/change-category sets the category of the given event keys
// in the app's events document. events must be a JSON array of event key strings;
// keys that cannot be used as field names are rejected and nothing is written.

describe('Data manager: change event category', function() {
    var API_KEY_ADMIN = '';
    var APP_ID = '';
    var EMPTY_APP_ID = '';
    var STAMP = Date.now();

    /**
     * Call change-category
     * @param {object} query - query params besides api_key
     * @returns {Promise<object>} response
     */
    function changeCategory(query) {
        return request.post('/i/data-manager/event/change-category').query({api_key: API_KEY_ADMIN}).type('form').send(query);
    }

    /**
     * The app's events document
     * @param {string} appId - app id
     * @returns {Promise<object>} the document
     */
    function eventsDoc(appId) {
        return testUtils.db.collection('events').findOne({_id: testUtils.db.ObjectID(appId)});
    }

    before(async function() {
        API_KEY_ADMIN = testUtils.get('API_KEY_ADMIN');
        var res = await request.get('/i/apps/create').query({api_key: API_KEY_ADMIN, args: JSON.stringify({name: 'dm_change_category_' + STAMP})});
        res.status.should.equal(200, res.text);
        APP_ID = res.body._id;
        res = await request.get('/i/apps/create').query({api_key: API_KEY_ADMIN, args: JSON.stringify({name: 'dm_change_category_empty_' + STAMP})});
        res.status.should.equal(200, res.text);
        EMPTY_APP_ID = res.body._id;
        await testUtils.db.collection('events').updateOne(
            {_id: testUtils.db.ObjectID(APP_ID)},
            {
                $set: {
                    list: ['purchase', 'login', 'logout'],
                    segments: {},
                    map: {purchase: {description: 'Bought something', category: 'old'}}
                }
            },
            {upsert: true}
        );
        await testUtils.db.collection('events').deleteOne({_id: testUtils.db.ObjectID(EMPTY_APP_ID)});
    });

    after(async function() {
        if (APP_ID) {
            await request.get('/i/apps/delete').query({api_key: API_KEY_ADMIN, args: JSON.stringify({app_id: APP_ID})});
        }
        if (EMPTY_APP_ID) {
            await request.get('/i/apps/delete').query({api_key: API_KEY_ADMIN, args: JSON.stringify({app_id: EMPTY_APP_ID})});
        }
    });

    it('sets the category of existing and new map entries and keeps their other fields', async function() {
        var res = await changeCategory({app_id: APP_ID, category: 'cat_a', events: JSON.stringify(['purchase', 'login'])});
        res.status.should.equal(200, res.text);
        res.body.should.have.property('result', 'Success');

        var doc = await eventsDoc(APP_ID);
        doc.map.should.eql({
            purchase: {description: 'Bought something', category: 'cat_a'},
            login: {category: 'cat_a'}
        });
        doc.list.should.eql(['purchase', 'login', 'logout']);
    });

    ['__proto__', 'constructor', 'prototype'].forEach(function(key) {
        it('rejects the event key ' + key + ' and writes nothing', async function() {
            var before = await eventsDoc(APP_ID);
            var res = await changeCategory({app_id: APP_ID, category: 'cat_bad', events: JSON.stringify(['logout', key])});
            res.status.should.equal(400, res.text);
            res.body.should.have.property('result', 'Invalid event key: ' + key);
            (await eventsDoc(APP_ID)).should.eql(before);
        });
    });

    it('still works for a normal key after rejected requests', async function() {
        var res = await changeCategory({app_id: APP_ID, category: 'cat_b', events: JSON.stringify(['logout'])});
        res.status.should.equal(200, res.text);

        var doc = await eventsDoc(APP_ID);
        doc.map.should.eql({
            purchase: {description: 'Bought something', category: 'cat_a'},
            login: {category: 'cat_a'},
            logout: {category: 'cat_b'}
        });
    });

    it('rejects events that are not an array of strings', async function() {
        var before = await eventsDoc(APP_ID);
        var bodies = [
            JSON.stringify({purchase: true}),
            JSON.stringify('purchase'),
            JSON.stringify([]),
            JSON.stringify(['purchase', 5]),
            JSON.stringify([['purchase']])
        ];
        for (var i = 0; i < bodies.length; i++) {
            var res = await changeCategory({app_id: APP_ID, category: 'cat_bad', events: bodies[i]});
            res.status.should.equal(400, bodies[i] + ' -> ' + res.text);
        }
        (await eventsDoc(APP_ID)).should.eql(before);
    });

    it('rejects events that are not valid JSON', async function() {
        var res = await changeCategory({app_id: APP_ID, category: 'cat_bad', events: '["purchase"'});
        res.status.should.equal(400, res.text);
        res.body.should.have.property('result', 'Invalid events');
    });

    it('returns 404 when the app has no events document', async function() {
        var res = await changeCategory({app_id: EMPTY_APP_ID, category: 'cat_a', events: JSON.stringify(['purchase'])});
        res.status.should.equal(404, res.text);
        should.not.exist(await eventsDoc(EMPTY_APP_ID));
    });
});
