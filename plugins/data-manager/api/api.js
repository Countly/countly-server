const FEATURE_NAME = 'data_manager';
const SUB_FEATURE_REDACTION = FEATURE_NAME + '_redaction';
const SUB_FEATURE_TRANSFORMATIONS = FEATURE_NAME + '_transformations';
const common = require('../../../api/utils/common.js');
const { validateRead, validateCreate, validateDelete, validateUpdate } = require('../../../api/utils/rights.js');
const plugins = require('../../pluginManager.js');
const log = require('./../../../api/utils/log.js')(FEATURE_NAME + ':core-api');
const auditLog = require('./parts/auditLogs');
plugins.register("/permissions/features", function(ob) {
    ob.features.push(FEATURE_NAME);
    ob.features.push(SUB_FEATURE_REDACTION);
    ob.features.push(SUB_FEATURE_TRANSFORMATIONS);
    ob.featuresPermissionDependency[SUB_FEATURE_TRANSFORMATIONS] = {
        c: {
            [FEATURE_NAME]: ['r'],
        },
        r: {
            [FEATURE_NAME]: ['r'],
        },
        u: {
            [FEATURE_NAME]: ['r'],
        },
        d: {
            [FEATURE_NAME]: ['r']
        },
    };
    // c,u,d mean the same thing here, so they are dependency of each other
    ob.featuresPermissionDependency[SUB_FEATURE_REDACTION] = {
        c: {
            [SUB_FEATURE_REDACTION]: ['r', 'u', 'd'],
            [FEATURE_NAME]: ['u']
        },
        r: {
            [FEATURE_NAME]: ['r']
        },
        u: {
            [SUB_FEATURE_REDACTION]: ['r', 'c', 'd'],
            [FEATURE_NAME]: ['u']
        },
        d: {
            [SUB_FEATURE_REDACTION]: ['r', 'c', 'u'],
            [FEATURE_NAME]: ['u']
        },
    };
});

try {
    if (plugins.isPluginEnabled('drill')) {
        require('./api.extended')();
    }
}
catch (e) {
    log.d('running in basic mode');
}

plugins.register("/o/data-manager/events", function(ob) {
    validateRead(ob.params, FEATURE_NAME, async function() {
        try {
            let appId = ob.params.qstring.app_id;

            let events = await common.db.collection('events')
                .findOne({ '_id': common.db.ObjectID(appId) });
            let auditLogs = await auditLog.eventsAuditLogs(events?.list);
            let memberIds = [...auditLogs.map(al=>{
                return al.user_id;
            }) ];

            let membersMap = {};
            let members = await common.db.collection('members')
                .find({_id: {$in: memberIds.map(id=>common.db.ObjectID(id))}}, {projection: {'full_name': 1, '_id': 1}})
                .toArray();
            members.forEach(member=>{
                membersMap[member._id] = member.full_name;
            });

            events = events?.list
                .filter(ev=>{
                    return !ev.startsWith('[CLY]');
                })
                .map(ev=>{
                    let combined = {segments: events?.segments[ev] || [], key: ev};
                    let mapObj = events?.map?.[ev] || {};
                    return {...combined, ...mapObj};
                });

            const eventMap = {};
            events?.forEach(ev=>{
                eventMap[ev.key] = ev;
            });
            auditLogs.forEach(al=>{
                al.userName = membersMap[al.user_id];
                let key = al.event;
                eventMap[key].audit = al;
            });

            common.returnOutput(ob.params, Object.values(eventMap));
        }
        catch (e) {
            log.e(e);
            common.returnMessage(ob.params, 500, "Error");
        }
    });
    return true;
});

plugins.register("/o/data-manager/category", function(ob) {
    validateRead(ob.params, FEATURE_NAME, async function() {
        try {
            let appId = ob.params.qstring.app_id;

            let categories = await common.db.collection("event_categories")
                .find({app: appId}).toArray();


            common.returnOutput(ob.params, categories);
        }
        catch (e) {
            log.e(e);
            common.returnMessage(ob.params, 500, "Error");
        }
    });
    return true;
});

plugins.register("/i/data-manager/category/create", function(ob) {
    validateCreate(ob.params, FEATURE_NAME, async function() {
        try {
            let appId = ob.params.qstring.app_id;
            let categories = JSON.parse(ob.params.qstring.categories);
            if (!categories?.length) {
                throw new Error('categories cannot be empty');
            }
            const docs = categories.map(cat=>{
                return {
                    app: appId,
                    name: cat
                };
            });
            common.db.collection("event_categories").insertMany(docs);
            plugins.dispatch("/systemlogs", {params: ob.params, action: "dm-category-category", data: { categories: categories }});
            common.returnOutput(ob.params, "Success");
        }
        catch (e) {
            log.e(e);
            common.returnMessage(ob.params, 500, "Error");
        }
    });
    return true;
});

plugins.register("/i/data-manager/category/edit", function(ob) {
    validateUpdate(ob.params, FEATURE_NAME, async function() {
        try {
            let appId = ob.params.qstring.app_id;
            let categories = JSON.parse(ob.params.qstring.categories);
            if (!Array.isArray(categories)) {
                throw new Error('categories must be an array');
            }
            // ids of categories that belong to another app are ignored, so the rest of
            // the batch is still applied and no other app's category is changed
            const givenIds = categories.filter(category => category && category._id).map(category => common.db.ObjectID(category._id + ""));
            const foreignIds = new Set();
            if (givenIds.length) {
                const foreign = await common.db.collection("event_categories")
                    .find({_id: {$in: givenIds}, app: {$ne: appId}}, {projection: {_id: 1}}).toArray();
                foreign.forEach(doc => foreignIds.add(doc._id + ""));
            }
            categories = categories.filter(category => category && !(category._id && foreignIds.has(category._id + "")));
            const bulkArray = [];
            categories.forEach(category=> {
                let id = common.db.ObjectID();
                if (category._id) {
                    id = common.db.ObjectID(category._id + "");
                }
                bulkArray.push({
                    'updateOne': {
                        'filter': {
                            '_id': id,
                            app: appId
                        },
                        'update': {
                            '$set': {
                                'name': category.name,
                                app: appId
                            }
                        },
                        "upsert": true
                    }
                });
            });
            if (bulkArray.length) {
                await common.db.collection("event_categories").bulkWrite(bulkArray);
            }
            plugins.dispatch("/systemlogs", {params: ob.params, action: "dm-category-edit", data: { categories: categories}});
            common.returnOutput(ob.params, "Success");
        }
        catch (e) {
            log.e(e);
            common.returnMessage(ob.params, 500, "Error");
        }
    });
    return true;
});

plugins.register("/i/data-manager/category/delete", function(ob) {
    validateDelete(ob.params, FEATURE_NAME, async function() {
        try {
            let categoryIds = JSON.parse(ob.params.qstring.categoryIds);
            let appId = ob.params.qstring.app_id;

            common.db.collection("event_categories")
                .deleteMany(
                    {
                        "_id": {$in: categoryIds.map(categoryId=>common.db.ObjectID(categoryId)) },
                        app: appId
                    }
                );

            plugins.dispatch("/systemlogs", {params: ob.params, action: "dm-category-delete", data: { ids: categoryIds }});

            common.returnOutput(ob.params, "Success");
        }
        catch (e) {
            log.e(e);
            common.returnMessage(ob.params, 500, "Error");
        }
    });
    return true;
});

plugins.register("/i/data-manager/event/change-category", function(ob) {
    validateUpdate(ob.params, FEATURE_NAME, async function() {
        try {
            let appId = ob.params.qstring.app_id;
            let category = ob.params.qstring.category;
            let events;
            try {
                events = typeof ob.params.qstring.events === "string" ? JSON.parse(ob.params.qstring.events) : ob.params.qstring.events;
            }
            catch (parseError) {
                common.returnMessage(ob.params, 400, "Invalid events");
                return;
            }
            if (!Array.isArray(events) || !events.length || !events.every(e => typeof e === "string")) {
                common.returnMessage(ob.params, 400, "events must be a non-empty array of event keys");
                return;
            }
            if (typeof category !== "string") {
                common.returnMessage(ob.params, 400, "category must be a string");
                return;
            }
            const invalidKey = events.find(e => common.isForbiddenFieldName(e));
            if (invalidKey !== undefined) {
                common.returnMessage(ob.params, 400, "Invalid event key: " + invalidKey);
                return;
            }

            const eventsData = await common.db.collection('events').findOne({'_id': common.db.ObjectID(appId)}, {projection: {map: 1}});
            if (!eventsData) {
                common.returnMessage(ob.params, 404, "No events found for this app");
                return;
            }

            const map = eventsData.map && typeof eventsData.map === "object" ? eventsData.map : {};

            events.forEach(e=>{
                if (Object.prototype.hasOwnProperty.call(map, e) && map[e] && typeof map[e] === "object") {
                    map[e].category = category;
                }
                else {
                    map[e] = {category: category};
                }
            });

            await common.db.collection('events').updateOne(
                {'_id': common.db.ObjectID(appId)},
                {$set: {map: map}}
            );

            events.forEach(event=>{
                plugins.dispatch("/systemlogs",
                    {
                        params: ob.params,
                        action: "dm-event-edit",
                        data: {
                            ev: event,
                            category: category
                        }
                    });
            });
            common.returnOutput(ob.params, "Success");
        }
        catch (e) {
            log.e(e);
            common.returnMessage(ob.params, 500, "Error");
        }
    });
    return true;
});