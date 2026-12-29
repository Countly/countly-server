var request = require('supertest');
var should = require('should');
var crypto = require('crypto');
var moment = require('moment-timezone');
var testUtils = require("../../test/testUtils");
var pluginManager = require("../../plugins/pluginManager.js");
request = request(testUtils.url);


const newReport = {"title": "titleA", "report_type": "core", "apps": [], "emails": ["a@abc.com"], "metrics": {"analytics": true, "crash": true, "revenue": true, "star-rating": true, "performance": true}, "metricsArray": [], "frequency": "daily", "timezone": "Europe/Tirane", "hour": 4, "minute": 0, "sendPdf": true};

const reports = [];

function getRequestURL(path) {
    const API_KEY_ADMIN = testUtils.get("API_KEY_ADMIN");
    const APP_ID = testUtils.get("APP_ID");
    return path + `?api_key=${API_KEY_ADMIN}&app_id=${APP_ID}`;
}

describe('Testing Reports', function() {
    describe('Testing Report CRUD', function() {
        before(function(done) {
            const app_key = testUtils.get("APP_KEY");
            const events = [{"key": "orderSubmit", "count": 1, "segmentation": {"a": "a", "b": "b"}}, {"key": "orderFinish", "count": 1}];
            request.get(getRequestURL('/i') + "&app_key=" + app_key + "&begin_session=1&device_id=1&events=" + encodeURIComponent(JSON.stringify(events)))
                .expect(200)
                .end(function(err, res) {
                    done();
                });

        });
        describe('Create Report', function() {
            it('should create report with valid params', function(done) {
                const API_KEY_ADMIN = testUtils.get("API_KEY_ADMIN");
                const APP_ID = testUtils.get("APP_ID");
                const reportConfig = Object.assign({}, newReport, {apps: [APP_ID]});

                request.get(getRequestURL('/i/reports/create') + "&args=" + JSON.stringify(reportConfig))
                    .expect(200)
                    .end(function(err, res) {
                        if (err) {
                            return done(err);
                        }
                        res.body.should.have.property('result', 'Success');
                        done();
                    });
            });
        });

        describe('Read Report', function() {
            it('should read report with valid params', function(done) {
                request.get(getRequestURL('/o/reports/all'))
                    .expect(200)
                    .end(function(err, res) {
                        if (err) {
                            return done(err);
                        }
                        res.body.forEach((r) =>{
                            reports.push(r);
                        });
                        reports.length.should.be.above(0);
                        done();
                    });
            });
        });
        describe('Update Report', function() {
            it('should able to update report with _id', function(done) {
                const APP_ID = testUtils.get("APP_ID");
                const reportID = reports[0]._id;
                const reportConfig = Object.assign({}, reports[0]);
                reportConfig.title = "test2";
                request.get(getRequestURL('/i/reports/update') + "&args=" + encodeURIComponent(JSON.stringify(reportConfig)))
                    .expect(200)
                    .end(function(err, res) {
                        if (err) {
                            return done(err);
                        }
                        request.get(getRequestURL('/o/reports/all'))
                            .expect(200)
                            .end(function(err, res) {
                                if (err) {
                                    return done(err);
                                }
                                res.body.forEach((r) =>{
                                    if (r._id === reportID) {
                                        r.should.have.property('title', 'test2');
                                        done();
                                    }
                                });

                            });
                    });
            });

            it('should not change the report owner on update', function(done) {
                const reportID = reports[0]._id;
                const originalUser = reports[0].user + "";
                const bogusUser = "000000000000000000000000";
                const reportConfig = Object.assign({}, reports[0], {user: bogusUser});
                request.get(getRequestURL('/i/reports/update') + "&args=" + encodeURIComponent(JSON.stringify(reportConfig)))
                    .expect(200)
                    .end(function(err) {
                        if (err) {
                            return done(err);
                        }
                        request.get(getRequestURL('/o/reports/all'))
                            .expect(200)
                            .end(function(err2, res) {
                                if (err2) {
                                    return done(err2);
                                }
                                var updated = res.body.filter(function(r) {
                                    return r._id === reportID;
                                })[0];
                                should.exist(updated);
                                (updated.user + "").should.not.equal(bogusUser);
                                (updated.user + "").should.equal(originalUser);
                                done();
                            });
                    });
            });

            it('should able to change report status', function(done) {
                const reportID = reports[0]._id;
                request.get(getRequestURL('/i/reports/status') + "&args=" + encodeURIComponent(JSON.stringify({[reportID]: false})))
                    .expect(200)
                    .end(function(err, res) {
                        if (err) {
                            return done(err);
                        }
                        request.get(getRequestURL('/o/reports/all'))
                            .expect(200)
                            .end(function(err, res) {
                                if (err) {
                                    return done(err);
                                }
                                res.body.forEach((r) =>{
                                    if (r._id === reportID) {
                                        r.should.have.property('enabled', false);
                                        done();
                                    }
                                });

                            });
                    });
            });
        });

        describe('Send Report Now', function() {
            it('should able to send report now', function(done) {
                const reportID = reports[0]._id;
                request.get(getRequestURL('/i/reports/send') + "&args=" + encodeURIComponent(JSON.stringify({_id: reportID})))
                    .expect(200)
                    .end(function(err, res) {
                        if (err) {
                            return done(err);
                        }
                        res.body.should.have.property("result", "No data to report");
                        done();
                    });
            });
        });

        describe('Preview Report', function() {
            it('should able to preview report', function(done) {
                const reportID = reports[0]._id;
                request.get(getRequestURL('/i/reports/send') + "&args=" + encodeURIComponent(JSON.stringify({_id: reportID})))
                    .expect(200)
                    .end(function(err, res) {
                        if (err) {
                            return done(err);
                        }
                        console.log(res.body);
                        // res.body.should.have.property("result", "No data to report")
                        done();
                    });
            });
        });

        describe('Delete Report', function() {
            it('should able to delete report', function(done) {
                const reportID = reports[0]._id;
                request.get(getRequestURL('/i/reports/delete') + "&args=" + encodeURIComponent(JSON.stringify({_id: reportID})))
                    .expect(200)
                    .end(function(err, res) {
                        if (err) {
                            return done(err);
                        }
                        done();
                    });
            });
        });

        describe('Cross-app authorization (missing report_type)', function() {
            var victimAppId = "";
            var scopedApiKey = "";
            var scopedUserId = "";
            var ownedReportId = "";
            var uniq = Date.now();

            it('should create a victim app and a user scoped to the base app only', function(done) {
                const API_KEY_ADMIN = testUtils.get("API_KEY_ADMIN");
                const APP_ID = testUtils.get("APP_ID");
                request.get('/i/apps/create?api_key=' + API_KEY_ADMIN + '&args=' + encodeURIComponent(JSON.stringify({name: "ReportsVictimApp", type: "mobile"})))
                    .expect(200)
                    .end(function(err, res) {
                        if (err) {
                            return done(err);
                        }
                        victimAppId = res.body._id;
                        var perm = { _: {a: [], u: [APP_ID]}, c: {}, r: {}, u: {}, d: {} };
                        ["c", "r", "u", "d"].forEach(function(t) {
                            perm[t][APP_ID] = {all: false, allowed: {reports: true}};
                        });
                        var userParams = {full_name: "reportsuser" + uniq, username: "reportsuser" + uniq, password: "p4ssw0rD!", email: "reportsuser" + uniq + "@mail.test", permission: perm};
                        request.get('/i/users/create?api_key=' + API_KEY_ADMIN + '&args=' + encodeURIComponent(JSON.stringify(userParams)))
                            .expect(200)
                            .end(function(err2, res2) {
                                if (err2) {
                                    return done(err2);
                                }
                                scopedApiKey = res2.body.api_key;
                                scopedUserId = res2.body._id;
                                should.exist(scopedApiKey);
                                done();
                            });
                    });
            });

            it('should reject creating a report for another app when report_type is omitted', function(done) {
                const APP_ID = testUtils.get("APP_ID");
                var cfg = {title: "sneaky", apps: [victimAppId], emails: ["a@abc.com"], metrics: {analytics: true}, frequency: "daily", timezone: "Etc/GMT", day: 1, hour: 0, minute: 0};
                request.get('/i/reports/create?api_key=' + scopedApiKey + '&app_id=' + APP_ID + '&args=' + JSON.stringify(cfg))
                    .expect(401)
                    .end(function(err) {
                        return done(err);
                    });
            });

            it('should allow creating a report for the owned app (report_type omitted)', function(done) {
                const APP_ID = testUtils.get("APP_ID");
                var cfg = {title: "ownedNoType", apps: [APP_ID], emails: ["a@abc.com"], metrics: {analytics: true}, frequency: "daily", timezone: "Etc/GMT", day: 1, hour: 0, minute: 0};
                request.get('/i/reports/create?api_key=' + scopedApiKey + '&app_id=' + APP_ID + '&args=' + JSON.stringify(cfg))
                    .expect(200)
                    .end(function(err, res) {
                        if (err) {
                            return done(err);
                        }
                        res.body.should.have.property('result', 'Success');
                        done();
                    });
            });

            it('should fetch the owned report id', function(done) {
                const APP_ID = testUtils.get("APP_ID");
                request.get('/o/reports/all?api_key=' + scopedApiKey + '&app_id=' + APP_ID)
                    .expect(200)
                    .end(function(err, res) {
                        if (err) {
                            return done(err);
                        }
                        var list = res.body;
                        var owned = Array.isArray(list) && list.filter(function(r) {
                            return r.title === "ownedNoType";
                        })[0];
                        should.exist(owned);
                        ownedReportId = owned._id;
                        done();
                    });
            });

            it('should reject updating an owned report to another app when report_type is omitted', function(done) {
                const APP_ID = testUtils.get("APP_ID");
                var cfg = {_id: ownedReportId, apps: [victimAppId], frequency: "daily", timezone: "Etc/GMT", day: 1, hour: 0, minute: 0};
                request.get('/i/reports/update?api_key=' + scopedApiKey + '&app_id=' + APP_ID + '&args=' + JSON.stringify(cfg))
                    .expect(401)
                    .end(function(err) {
                        return done(err);
                    });
            });

            after(function(done) {
                const API_KEY_ADMIN = testUtils.get("API_KEY_ADMIN");
                // best-effort cleanup of the created report, user and app
                request.get('/i/reports/delete?api_key=' + API_KEY_ADMIN + '&app_id=' + testUtils.get("APP_ID") + '&args=' + encodeURIComponent(JSON.stringify({_id: ownedReportId})))
                    .end(function() {
                        request.get('/i/users/delete?api_key=' + API_KEY_ADMIN + '&args=' + encodeURIComponent(JSON.stringify({user_ids: [scopedUserId]})))
                            .end(function() {
                                request.get('/i/apps/delete?api_key=' + API_KEY_ADMIN + '&args=' + encodeURIComponent(JSON.stringify({app_id: victimAppId})))
                                    .end(function() {
                                        done();
                                    });
                            });
                    });
            });
        });

        describe('reset app', function() {
            it('should reset data', function(done) {
                var params = {app_id: testUtils.get("APP_ID"), "period": "reset"};
                request
                    .get(getRequestURL('/i/apps/reset') + "&args=" + JSON.stringify(params))
                    .expect(200)
                    .end(function(err, res) {
                        if (err) {
                            return done(err);
                        }
                        var ob = JSON.parse(res.text);
                        ob.should.have.property('result', 'Success');
                        setTimeout(done, 500 * testUtils.testScalingFactor);
                    });
            });
        });

    });
});


// Regression tests for authorization of non-core report targets.
//
// A non-core report_type names the plugin that owns the report, and that plugin
// authorizes the target through /report/authorize: the dashboards plugin checks
// view access to the dashboard a "dashboards" report renders. That caller was
// commented out, so a member with reports rights could schedule a report against
// any dashboard id, including a private dashboard belonging to someone else.
//
// These go through the real HTTP endpoints with a real non-admin member, so the
// whole path is exercised: validateCreate, the report_type branch, the
// /report/authorize dispatch into the dashboards plugin, and the insert.

describe('Testing Reports non-core authorization', function() {
    var API_KEY_ADMIN = "";
    var APP_ID = "";
    var adminDashboardId = "";
    var memberDashboardId = "";
    var sharedDashIdForCleanup = "";
    var memberApiKey = "";
    var memberUserId = "";
    var VICTIM_APP_ID = "";
    var uniq = Date.now();

    /**
     * Build a dashboards-type report config
     * @param {string} dashboardId - dashboard the report renders
     * @returns {object} report config
     */
    function dashboardReport(dashboardId) {
        return {
            title: "noncore-authz-" + uniq,
            report_type: "dashboards",
            dashboards: dashboardId,
            emails: ["a@abc.com"],
            frequency: "daily",
            timezone: "Europe/Tirane",
            hour: 4,
            minute: 0,
            sendPdf: true
        };
    }

    it('should create a private dashboard as admin', function(done) {
        API_KEY_ADMIN = testUtils.get("API_KEY_ADMIN");
        APP_ID = testUtils.get("APP_ID");
        request.get('/i/dashboards/create?api_key=' + API_KEY_ADMIN + '&name=ReportsPrivateDash' + uniq + '&share_with=none')
            .expect(200)
            .end(function(err, res) {
                if (err) {
                    return done(err);
                }
                adminDashboardId = JSON.parse(res.text);
                should.exist(adminDashboardId);
                done();
            });
    });

    it('should create a non-admin member with reports rights on the test app', function(done) {
        var permission = {
            _: {a: [], u: [[APP_ID]]},
            c: {},
            r: {},
            u: {},
            d: {}
        };
        permission.c[APP_ID] = {all: false, allowed: {reports: true}};
        permission.r[APP_ID] = {all: false, allowed: {reports: true}};
        permission.u[APP_ID] = {all: false, allowed: {reports: true}};
        var userParams = {
            full_name: "reportsmember" + uniq,
            username: "reportsmember" + uniq,
            password: "p4ssw0rD!",
            email: "reportsmember" + uniq + "@mail.test",
            permission: permission
        };
        request.get('/i/users/create?api_key=' + API_KEY_ADMIN + '&args=' + encodeURIComponent(JSON.stringify(userParams)))
            .expect(200)
            .end(function(err, res) {
                if (err) {
                    return done(err);
                }
                memberApiKey = res.body.api_key;
                memberUserId = res.body._id;
                should.exist(memberApiKey);
                done();
            });
    });

    it('should create a second app the member has no rights on', function(done) {
        request.get('/i/apps/create?api_key=' + API_KEY_ADMIN
            + '&args=' + encodeURIComponent(JSON.stringify({name: "reportsVictim" + uniq, country: "TR", type: "mobile", category: "6", timezone: "Europe/Istanbul"})))
            .expect(200)
            .end(function(err, res) {
                if (err) {
                    return done(err);
                }
                VICTIM_APP_ID = res.body._id;
                should.exist(VICTIM_APP_ID);
                done();
            });
    });

    it('should reject a dashboards report for a dashboard the member cannot view', function(done) {
        request.get('/i/reports/create?api_key=' + memberApiKey + '&app_id=' + APP_ID
            + '&args=' + encodeURIComponent(JSON.stringify(dashboardReport(adminDashboardId))))
            .expect(401)
            .end(function(err) {
                if (err) {
                    return done(err);
                }
                done();
            });
    });

    it('should allow a dashboards report for the member own dashboard', function(done) {
        request.get('/i/dashboards/create?api_key=' + memberApiKey + '&name=MemberDash' + uniq + '&share_with=none')
            .expect(200)
            .end(function(err, res) {
                if (err) {
                    return done(err);
                }
                memberDashboardId = JSON.parse(res.text);
                request.get('/i/reports/create?api_key=' + memberApiKey + '&app_id=' + APP_ID
                    + '&args=' + encodeURIComponent(JSON.stringify(dashboardReport(memberDashboardId))))
                    .expect(200)
                    .end(function(e, r) {
                        if (e) {
                            return done(e);
                        }
                        r.body.should.have.property('result', 'Success');
                        done();
                    });
            });
    });

    it('should refuse a non-core report naming an app the member cannot read', function(done) {
        // apps used to be authorized only for core reports, so a non-core report could
        // carry any apps list at all
        var sneaky = Object.assign({}, dashboardReport(memberDashboardId), {apps: [VICTIM_APP_ID]});
        request.get('/i/reports/create?api_key=' + memberApiKey + '&app_id=' + APP_ID
            + '&args=' + encodeURIComponent(JSON.stringify(sneaky)))
            .expect(401)
            .end(function(err) {
                if (err) {
                    return done(err);
                }
                done();
            });
    });

    it('should refuse to convert a stored report onto an app the member cannot read', function(done) {
        // the second half of the chain: store apps while the type is non-core, then flip
        // report_type to core with apps omitted so the stored list survives unchecked
        var report = Object.assign({}, dashboardReport(memberDashboardId), {title: "convert-" + uniq});
        request.get('/i/reports/create?api_key=' + memberApiKey + '&app_id=' + APP_ID
            + '&args=' + encodeURIComponent(JSON.stringify(report)))
            .expect(200)
            .end(function(err) {
                if (err) {
                    return done(err);
                }
                request.get('/o/reports/all?api_key=' + memberApiKey + '&app_id=' + APP_ID)
                    .expect(200)
                    .end(function(e, r) {
                        if (e) {
                            return done(e);
                        }
                        var created = (r.body || []).filter(function(x) {
                            return x.title === "convert-" + uniq;
                        })[0];
                        should.exist(created);
                        // an admin plants the unauthorized apps list directly, standing in
                        // for the first half of the chain now that create refuses it
                        request.get('/i/reports/update?api_key=' + API_KEY_ADMIN + '&app_id=' + APP_ID
                            + '&args=' + encodeURIComponent(JSON.stringify({_id: created._id, apps: [VICTIM_APP_ID]})))
                            .expect(200)
                            .end(function(e1) {
                                if (e1) {
                                    return done(e1);
                                }
                                request.get('/i/reports/update?api_key=' + memberApiKey + '&app_id=' + APP_ID
                                    + '&args=' + encodeURIComponent(JSON.stringify({_id: created._id, report_type: "core"})))
                                    .expect(401)
                                    .end(function(e2) {
                                        if (e2) {
                                            return done(e2);
                                        }
                                        done();
                                    });
                            });
                    });
            });
    });

    it('should allow a dashboards report for a dashboard shared with the member', function(done) {
        // Dashboard permissions are deliberately separate from app permissions: a
        // dashboard can be shared with a member who has no access to the apps its
        // widgets reference, and they are meant to be able to view it and schedule a
        // report for it. This is the same admin-owned dashboard the member was
        // refused above, so the only thing that changes here is the share, which is
        // what proves authorization follows the share and not app rights.
        var sharedDashboardId = "";
        request.get('/i/dashboards/create?api_key=' + API_KEY_ADMIN
            + '&name=ReportsSharedDash' + uniq
            + '&share_with=selected-users'
            + '&shared_email_view=' + encodeURIComponent(JSON.stringify(["reportsmember" + uniq + "@mail.test"])))
            .expect(200)
            .end(function(err, res) {
                if (err) {
                    return done(err);
                }
                sharedDashboardId = JSON.parse(res.text);
                should.exist(sharedDashboardId);
                request.get('/i/reports/create?api_key=' + memberApiKey + '&app_id=' + APP_ID
                    + '&args=' + encodeURIComponent(JSON.stringify(dashboardReport(sharedDashboardId))))
                    .expect(200)
                    .end(function(e, r) {
                        if (e) {
                            return done(e);
                        }
                        r.body.should.have.property('result', 'Success');
                        sharedDashIdForCleanup = sharedDashboardId;
                        done();
                    });
            });
    });

    it('should not persist the authorize flag on the stored report', function(done) {
        request.get('/o/reports/all?api_key=' + memberApiKey + '&app_id=' + APP_ID)
            .expect(200)
            .end(function(err, res) {
                if (err) {
                    return done(err);
                }
                res.body.forEach(function(r) {
                    r.should.not.have.property('authorized');
                });
                done();
            });
    });

    it('should refuse a non-core report that supplies its own authorize flag', function(done) {
        // authorized is only how /report/authorize reports its result back, and it was
        // read after the dispatch without being cleared first. The dashboards handler
        // leaves it untouched when the dashboard cannot be found, and no handler runs at
        // all for a type no plugin owns, so on both paths a caller could answer the
        // check for themselves by sending the flag.
        var missingDashboard = Object.assign({}, dashboardReport("60f0f0f0f0f0f0f0f0f0f0f0"), {authorized: true, title: "forged-a-" + uniq});
        request.get('/i/reports/create?api_key=' + memberApiKey + '&app_id=' + APP_ID
            + '&args=' + encodeURIComponent(JSON.stringify(missingDashboard)))
            .expect(401)
            .end(function(err) {
                if (err) {
                    return done(err);
                }
                var unknownType = Object.assign({}, dashboardReport(memberDashboardId), {report_type: "nosuchplugin", authorized: true, title: "forged-b-" + uniq});
                request.get('/i/reports/create?api_key=' + memberApiKey + '&app_id=' + APP_ID
                    + '&args=' + encodeURIComponent(JSON.stringify(unknownType)))
                    .expect(401)
                    .end(function(e) {
                        if (e) {
                            return done(e);
                        }
                        done();
                    });
            });
    });

    it('should refuse an apps value that is not a list', function(done) {
        // a non-array apps was read as "no apps" and stored unchecked, and an update
        // flipping report_type to core then started using it
        var odd = Object.assign({}, dashboardReport(memberDashboardId), {apps: {0: VICTIM_APP_ID}, title: "oddapps-" + uniq});
        request.get('/i/reports/create?api_key=' + memberApiKey + '&app_id=' + APP_ID
            + '&args=' + encodeURIComponent(JSON.stringify(odd)))
            .expect(400)
            .end(function(err) {
                if (err) {
                    return done(err);
                }
                done();
            });
    });

    it('should still allow a core report for an app the member has rights on', function(done) {
        var coreReport = Object.assign({}, newReport, {apps: [APP_ID], title: "noncore-core-control-" + uniq});
        request.get('/i/reports/create?api_key=' + memberApiKey + '&app_id=' + APP_ID
            + '&args=' + encodeURIComponent(JSON.stringify(coreReport)))
            .expect(200)
            .end(function(err, res) {
                if (err) {
                    return done(err);
                }
                res.body.should.have.property('result', 'Success');
                done();
            });
    });

    after(function(done) {
        // remove everything this block created: the reports it scheduled, both
        // dashboards, and the member
        request.get('/o/reports/all?api_key=' + API_KEY_ADMIN + '&app_id=' + APP_ID)
            .end(function(listErr, listRes) {
                var created = ((listRes && listRes.body) || []).filter(function(r) {
                    return typeof r.title === "string" && r.title.indexOf("" + uniq) > -1;
                });
                var pending = created.length;
                /**
                 * Delete the dashboards and the member once reports are gone
                 * @returns {void}
                 */
                function cleanupRest() {
                    var dashboards = [adminDashboardId, memberDashboardId, sharedDashIdForCleanup].filter(Boolean);
                    /**
                     * Delete the second app, if one was created, and finish
                     * @returns {void}
                     */
                    function deleteVictimApp() {
                        if (!VICTIM_APP_ID) {
                            return done();
                        }
                        request.get('/i/apps/delete?api_key=' + API_KEY_ADMIN + '&args=' + encodeURIComponent(JSON.stringify({app_id: VICTIM_APP_ID})))
                            .end(function() {
                                done();
                            });
                    }
                    /**
                     * Delete the dashboards one at a time, then the member
                     * @param {number} i - index into dashboards
                     * @returns {void}
                     */
                    function deleteDashboard(i) {
                        if (i >= dashboards.length) {
                            return request.get('/i/users/delete?api_key=' + API_KEY_ADMIN + '&args=' + encodeURIComponent(JSON.stringify({user_ids: [memberUserId]})))
                                .end(function() {
                                    deleteVictimApp();
                                });
                        }
                        request.get('/i/dashboards/delete?api_key=' + API_KEY_ADMIN + '&dashboard_id=' + dashboards[i])
                            .end(function() {
                                deleteDashboard(i + 1);
                            });
                    }
                    deleteDashboard(0);
                }
                if (!pending) {
                    return cleanupRest();
                }
                created.forEach(function(r) {
                    request.get('/i/reports/delete?api_key=' + API_KEY_ADMIN + '&app_id=' + APP_ID + '&args=' + encodeURIComponent(JSON.stringify({_id: r._id})))
                        .end(function() {
                            pending--;
                            if (!pending) {
                                cleanupRest();
                            }
                        });
                });
            });
    });
});


// Regression tests for what happens to a report after its owner loses access to the app
// it covers.
//
// Owning a report is not the same as being allowed to read the apps it covers, but every
// one of these paths was scoped by owner alone. So a member who scheduled a report while
// they held an app, then lost that access while keeping reports rights elsewhere, could
// still re-enable it, send it to themselves on demand, and render its contents straight
// into a response.
//
// Both directions are covered: the exploit stops working, and everything a member is
// still entitled to do keeps working.
describe('Testing Reports after access is revoked', function() {
    var API_KEY_ADMIN = "";
    var APP_A = "";
    var APP_B = "";
    var memberApiKey = "";
    var memberId = "";
    var reportOnA = "";
    var reportOnB = "";
    var uniq = Date.now();

    /**
     * Build a core report config for the given apps
     * @param {Array} apps - app ids
     * @param {string} title - report title
     * @returns {object} report config
     */
    function reportFor(apps, title) {
        return Object.assign({}, newReport, {
            title: title,
            apps: apps,
            //only a metric the reports plugin resolves itself. Anything it does not own
            //goes out over /email/report, and when no plugin answers - which is what
            //star-rating and performance do in the plugin test run - the render sits on
            //the 30s cancel timeout before giving up. The happy path below renders twice,
            //once to send and once to preview, which is over mocha's 50s cap.
            metrics: {analytics: true},
            emails: ["revoked-" + uniq + "@mail.test"]
        });
    }

    /**
     * Set the member's reports permissions to exactly the given apps
     * @param {Array} apps - app ids to grant
     * @param {Function} cb - callback
     * @returns {void}
     */
    function grantReportsOn(apps, cb) {
        var permission = {_: {a: [], u: [apps]}, c: {}, r: {}, u: {}, d: {}};
        apps.forEach(function(a) {
            permission.c[a] = {all: false, allowed: {reports: true}};
            permission.r[a] = {all: false, allowed: {reports: true}};
            permission.u[a] = {all: false, allowed: {reports: true}};
            permission.d[a] = {all: false, allowed: {reports: true}};
        });
        request.get('/i/users/update?api_key=' + API_KEY_ADMIN + '&args=' + encodeURIComponent(JSON.stringify({user_id: memberId, permission: permission})))
            .end(function() {
                cb();
            });
    }

    /**
     * Find one of the member's reports by title
     * @param {string} title - report title
     * @param {Function} cb - cb(id)
     * @returns {void}
     */
    function findReportIdByTitle(title, cb) {
        request.get('/o/reports/all?api_key=' + API_KEY_ADMIN + '&app_id=' + APP_A)
            .end(function(err, res) {
                var list = (res && res.body) || [];
                var found = list.filter(function(r) {
                    return r.title === title;
                })[0];
                cb(found && found._id);
            });
    }

    it('should set up two apps and a member with reports rights on both', function(done) {
        API_KEY_ADMIN = testUtils.get("API_KEY_ADMIN");
        APP_A = testUtils.get("APP_ID");
        request.get('/i/apps/create?api_key=' + API_KEY_ADMIN + '&args=' + encodeURIComponent(JSON.stringify({name: "revokedAppB" + uniq, country: "TR", type: "mobile", category: "6", timezone: "Europe/Istanbul"})))
            .expect(200)
            .end(function(err, res) {
                if (err) {
                    return done(err);
                }
                APP_B = res.body._id;
                should.exist(APP_B);
                var permission = {_: {a: [], u: [[APP_A, APP_B]]}, c: {}, r: {}, u: {}, d: {}};
                [APP_A, APP_B].forEach(function(a) {
                    permission.c[a] = {all: false, allowed: {reports: true}};
                    permission.r[a] = {all: false, allowed: {reports: true}};
                    permission.u[a] = {all: false, allowed: {reports: true}};
                    permission.d[a] = {all: false, allowed: {reports: true}};
                });
                var userParams = {
                    full_name: "reportrevoked" + uniq,
                    username: "reportrevoked" + uniq,
                    password: "p4ssw0rD!",
                    email: "reportrevoked" + uniq + "@mail.test",
                    permission: permission
                };
                request.get('/i/users/create?api_key=' + API_KEY_ADMIN + '&args=' + encodeURIComponent(JSON.stringify(userParams)))
                    .expect(200)
                    .end(function(e, r) {
                        if (e) {
                            return done(e);
                        }
                        memberApiKey = r.body.api_key;
                        memberId = r.body._id;
                        should.exist(memberApiKey);
                        done();
                    });
            });
    });

    it('should let the member create a report on each app while they have both', function(done) {
        request.get('/i/reports/create?api_key=' + memberApiKey + '&app_id=' + APP_A + '&args=' + encodeURIComponent(JSON.stringify(reportFor([APP_A], "revokedA-" + uniq))))
            .expect(200)
            .end(function(err) {
                if (err) {
                    return done(err);
                }
                request.get('/i/reports/create?api_key=' + memberApiKey + '&app_id=' + APP_B + '&args=' + encodeURIComponent(JSON.stringify(reportFor([APP_B], "revokedB-" + uniq))))
                    .expect(200)
                    .end(function(e) {
                        if (e) {
                            return done(e);
                        }
                        findReportIdByTitle("revokedA-" + uniq, function(idA) {
                            should.exist(idA);
                            reportOnA = idA + "";
                            findReportIdByTitle("revokedB-" + uniq, function(idB) {
                                should.exist(idB);
                                reportOnB = idB + "";
                                done();
                            });
                        });
                    });
            });
    });

    it('should revoke access to the first app, keeping reports rights on the second', function(done) {
        grantReportsOn([APP_B], function() {
            done();
        });
    });

    // the exploit

    it('should refuse to enable the revoked app report', function(done) {
        var status = {};
        status[reportOnA] = true;
        request.get('/i/reports/status?api_key=' + memberApiKey + '&app_id=' + APP_B + '&args=' + encodeURIComponent(JSON.stringify(status)))
            .expect(401)
            .end(function(err) {
                if (err) {
                    return done(err);
                }
                done();
            });
    });

    it('should refuse to enable the revoked app report with a truthy non-boolean', function(done) {
        // the authorization matched only true / "true", while the sender treats anything
        // that is not the string "false" as enabled, so a 1 switched the report back on
        // without ever being checked
        var status = {};
        status[reportOnA] = 1;
        request.get('/i/reports/status?api_key=' + memberApiKey + '&app_id=' + APP_B + '&args=' + encodeURIComponent(JSON.stringify(status)))
            .expect(401)
            .end(function(err) {
                if (err) {
                    return done(err);
                }
                done();
            });
    });

    it('should answer a status change that has nothing to act on', function(done) {
        // the write was the only thing that answered, so an empty args left the request
        // open until it timed out
        request.get('/i/reports/status?api_key=' + memberApiKey + '&app_id=' + APP_B + '&args=' + encodeURIComponent(JSON.stringify({})))
            .expect(400)
            .end(function(err) {
                if (err) {
                    return done(err);
                }
                done();
            });
    });

    it('should refuse to send the revoked app report on demand', function(done) {
        request.get('/i/reports/send?api_key=' + memberApiKey + '&app_id=' + APP_B + '&args=' + encodeURIComponent(JSON.stringify({_id: reportOnA})))
            .expect(401)
            .end(function(err) {
                if (err) {
                    return done(err);
                }
                done();
            });
    });

    it('should refuse to render the revoked app report as a preview', function(done) {
        // the most direct case: this returns the app's figures in the response body
        request.get('/i/reports/preview?api_key=' + memberApiKey + '&app_id=' + APP_B + '&args=' + encodeURIComponent(JSON.stringify({_id: reportOnA})))
            .expect(401)
            .end(function(err) {
                if (err) {
                    return done(err);
                }
                done();
            });
    });

    it('should not have enabled the report despite the attempts', function(done) {
        request.get('/o/reports/all?api_key=' + API_KEY_ADMIN + '&app_id=' + APP_A)
            .expect(200)
            .end(function(err, res) {
                if (err) {
                    return done(err);
                }
                var found = ((res.body) || []).filter(function(r) {
                    return r._id + "" === reportOnA;
                })[0];
                should.exist(found);
                //a report that was never switched on carries no enabled field at all -
                //create does not write one - so compare rather than dereference. Reading
                //.should off undefined turned this into a TypeError instead of a verdict.
                (found.enabled === true).should.equal(false);
                done();
            });
    });

    // the happy paths, which have to keep working

    it('should still let the member enable and disable a report on the app they hold', function(done) {
        var on = {};
        on[reportOnB] = true;
        request.get('/i/reports/status?api_key=' + memberApiKey + '&app_id=' + APP_B + '&args=' + encodeURIComponent(JSON.stringify(on)))
            .expect(200)
            .end(function(err) {
                if (err) {
                    return done(err);
                }
                var off = {};
                off[reportOnB] = false;
                request.get('/i/reports/status?api_key=' + memberApiKey + '&app_id=' + APP_B + '&args=' + encodeURIComponent(JSON.stringify(off)))
                    .expect(200)
                    .end(function(e) {
                        if (e) {
                            return done(e);
                        }
                        done();
                    });
            });
    });

    it('should still let the member send and preview a report on the app they hold', function(done) {
        request.get('/i/reports/send?api_key=' + memberApiKey + '&app_id=' + APP_B + '&args=' + encodeURIComponent(JSON.stringify({_id: reportOnB})))
            .expect(200)
            .end(function(err) {
                if (err) {
                    return done(err);
                }
                request.get('/i/reports/preview?api_key=' + memberApiKey + '&app_id=' + APP_B + '&args=' + encodeURIComponent(JSON.stringify({_id: reportOnB})))
                    .expect(200)
                    .end(function(e) {
                        if (e) {
                            return done(e);
                        }
                        done();
                    });
            });
    });

    it('should let the member switch OFF the revoked app report, so they are not stuck with it', function(done) {
        // deliberately allowed: disabling only reduces what the report does, and refusing
        // would leave them unable to stop mail they no longer want
        var off = {};
        off[reportOnA] = false;
        request.get('/i/reports/status?api_key=' + memberApiKey + '&app_id=' + APP_B + '&args=' + encodeURIComponent(JSON.stringify(off)))
            .expect(200)
            .end(function(err) {
                if (err) {
                    return done(err);
                }
                done();
            });
    });

    it('should let a global admin send and enable any report', function(done) {
        var on = {};
        on[reportOnA] = true;
        request.get('/i/reports/status?api_key=' + API_KEY_ADMIN + '&app_id=' + APP_A + '&args=' + encodeURIComponent(JSON.stringify(on)))
            .expect(200)
            .end(function(err) {
                if (err) {
                    return done(err);
                }
                request.get('/i/reports/send?api_key=' + API_KEY_ADMIN + '&app_id=' + APP_A + '&args=' + encodeURIComponent(JSON.stringify({_id: reportOnA})))
                    .expect(200)
                    .end(function(e) {
                        if (e) {
                            return done(e);
                        }
                        done();
                    });
            });
    });

    it('should let the member delete the revoked app report they own', function(done) {
        // also deliberately allowed: deleting cannot reach another app's data, and the
        // owner needs a way to clean up
        request.get('/i/reports/delete?api_key=' + memberApiKey + '&app_id=' + APP_B + '&args=' + encodeURIComponent(JSON.stringify({_id: reportOnA})))
            .expect(200)
            .end(function(err) {
                if (err) {
                    return done(err);
                }
                done();
            });
    });

    after(function(done) {
        /**
         * remove the member and the extra app once the reports are gone
         * @returns {void}
         */
        function cleanupRest() {
            request.get('/i/users/delete?api_key=' + API_KEY_ADMIN + '&args=' + encodeURIComponent(JSON.stringify({user_ids: [memberId]})))
                .end(function() {
                    if (!APP_B) {
                        return done();
                    }
                    request.get('/i/apps/delete?api_key=' + API_KEY_ADMIN + '&args=' + encodeURIComponent(JSON.stringify({app_id: APP_B})))
                        .end(function() {
                            done();
                        });
                });
        }
        request.get('/i/reports/delete?api_key=' + API_KEY_ADMIN + '&app_id=' + APP_A + '&args=' + encodeURIComponent(JSON.stringify({_id: reportOnB})))
            .end(function() {
                request.get('/i/reports/delete?api_key=' + API_KEY_ADMIN + '&app_id=' + APP_A + '&args=' + encodeURIComponent(JSON.stringify({_id: reportOnA})))
                    .end(function() {
                        cleanupRest();
                    });
            });
    });
});

describe('Testing report subscription links', function() {
    let API_KEY_ADMIN = "";
    let APP_ID = "";
    const uniq = Date.now();
    const email = "subscription-" + uniq + "@abc.com";
    let secretKey = "";
    let reportId = "";
    let deletedReportId = "";

    /**
     * build the data parameter of a subscription link, the same way the report sender does
     * @param {string} id - report id
     * @param {string} mail - subscriber email
     * @returns {string} encoded data parameter
     */
    function linkData(id, mail) {
        const iv = crypto.randomBytes(16);
        const cipher = crypto.createCipheriv('aes-256-gcm', secretKey, iv);
        const encrypted = Buffer.concat([cipher.update(JSON.stringify({reportID: id, email: mail})), cipher.final()]);
        return encodeURIComponent(JSON.stringify({iv: iv.toString('hex'), content: encrypted.toString('hex'), authTag: cipher.getAuthTag().toString('hex')}));
    }

    /**
     * create a core report on the test app and return its id
     * @param {string} title - report title
     * @returns {Promise<string>} report id
     */
    async function createReport(title) {
        const reportConfig = Object.assign({}, newReport, {title: title, apps: [APP_ID], emails: [email]});
        await request.get('/i/reports/create?api_key=' + API_KEY_ADMIN + '&app_id=' + APP_ID + '&args=' + encodeURIComponent(JSON.stringify(reportConfig))).expect(200);
        const report = await testUtils.db.collection('reports').findOne({title: title});
        should.exist(report);
        return report._id + "";
    }

    /**
     * read the emails of the report
     * @returns {Promise<Array>} report emails
     */
    async function reportEmails() {
        const report = await testUtils.db.collection('reports').findOne({_id: testUtils.db.ObjectID(reportId)});
        return report.emails;
    }

    before(async function() {
        API_KEY_ADMIN = testUtils.get("API_KEY_ADMIN");
        APP_ID = testUtils.get("APP_ID");
        const config = await testUtils.db.collection('plugins').findOne({_id: "plugins"});
        secretKey = config.reports.secretKey;
        should.exist(secretKey);
        reportId = await createReport("subscription-" + uniq);
        deletedReportId = await createReport("subscription-deleted-" + uniq);
        await request.get('/i/reports/delete?api_key=' + API_KEY_ADMIN + '&app_id=' + APP_ID + '&args=' + encodeURIComponent(JSON.stringify({_id: deletedReportId}))).expect(200);
    });

    ['unsubscribe_report', 'subscribe_report'].forEach(function(endpoint) {
        describe('/' + endpoint, function() {
            it('should answer a link without data with 400', async function() {
                await request.get('/' + endpoint).expect('Content-Type', /text\/html/).expect(400);
            });

            it('should answer a malformed data parameter with 400', async function() {
                await request.get('/' + endpoint + '?data=' + encodeURIComponent('{"iv":')).expect('Content-Type', /text\/html/).expect(400);
                await request.get('/' + endpoint + '?data=null').expect(400);
            });

            it('should answer a token that does not decrypt with 400', async function() {
                const data = {iv: crypto.randomBytes(16).toString('hex'), content: crypto.randomBytes(40).toString('hex'), authTag: crypto.randomBytes(16).toString('hex')};
                await request.get('/' + endpoint + '?data=' + encodeURIComponent(JSON.stringify(data))).expect('Content-Type', /text\/html/).expect(400);
            });

            it('should answer a valid token for a deleted report with 404', async function() {
                await request.get('/' + endpoint + '?data=' + linkData(deletedReportId, email)).expect('Content-Type', /text\/html/).expect(404);
                should.not.exist(await testUtils.db.collection('reports').findOne({_id: testUtils.db.ObjectID(deletedReportId)}));
            });

            it('should keep serving the dashboard', async function() {
                await request.get('/login').expect(200);
            });
        });
    });

    it('should unsubscribe with a valid link', async function() {
        const res = await request.get('/unsubscribe_report?data=' + linkData(reportId, email)).expect('Content-Type', /text\/html/).expect(200);
        res.text.should.containEql('_changeSubscriptions()');
        (await reportEmails()).should.not.containEql(email);
    });

    it('should subscribe again with the same link', async function() {
        const res = await request.get('/subscribe_report?data=' + linkData(reportId, email)).expect('Content-Type', /text\/html/).expect(200);
        res.text.should.containEql('_changeSubscriptions()');
        (await reportEmails()).should.containEql(email);
    });

    after(async function() {
        if (reportId) {
            await request.get('/i/reports/delete?api_key=' + API_KEY_ADMIN + '&app_id=' + APP_ID + '&args=' + encodeURIComponent(JSON.stringify({_id: reportId})));
        }
    });
});

/**
 * A report is stored under its owner and renders as that owner, so managing,
 * sending and rendering one needs a credential with the owner's full access.
 *
 * Fixtures: an app without data, so an allowed send, preview or pdf answers "No data
 * to report" without mailing or launching a renderer, one report on it, and tokens
 * of the admin: one with every right on that app, one in the older format limited to
 * the app, and one without restrictions.
 */
describe('Testing Reports through a token', function() {
    const uniq = Date.now();
    const tokens = {};
    let apiKey = "";
    let appId = "";
    let reportId = "";
    let fixture = null;

    /**
     * Call a report action
     * @param {string} action - action name
     * @param {object} credential - api_key or auth_token
     * @param {object} args - action arguments
     * @returns {Promise<object>} the response
     */
    function call(action, credential, args) {
        return request.get('/i/reports/' + action).query(Object.assign({app_id: appId, args: JSON.stringify(args)}, credential));
    }

    /**
     * Read the stored reports of the fixture app
     * @returns {Promise<Array>} report documents
     */
    function storedReports() {
        return testUtils.db.collection('reports').find({apps: appId}).sort({_id: 1}).toArray();
    }

    /**
     * Build a core report on the fixture app
     * @param {string} title - report title
     * @returns {object} report config
     */
    function reportConfig(title) {
        return Object.assign({}, newReport, {title: title, apps: [appId], metrics: {analytics: true}});
    }

    before(async function() {
        apiKey = testUtils.get("API_KEY_ADMIN");
        const app = await request.get('/i/apps/create').query({api_key: apiKey, args: JSON.stringify({name: "reportsToken" + uniq})});
        app.status.should.equal(200, app.text);
        appId = app.body._id;

        const created = await call('create', {api_key: apiKey}, reportConfig("token-" + uniq));
        created.status.should.equal(200, created.text);
        const stored = await storedReports();
        stored.length.should.equal(1);
        fixture = stored[0];
        reportId = fixture._id + "";

        const all = {[appId]: {all: true, allowed: {}}};
        const permission = {_: {a: [appId], u: [[appId]]}, c: all, r: all, u: all, d: all};
        const restricted = await request.get('/i/token/create').query({api_key: apiKey, multi: true, ttl: 3600, permission: JSON.stringify(permission)});
        restricted.status.should.equal(200, restricted.text);
        tokens.permission = restricted.body.result;

        const unrestricted = await request.get('/i/token/create').query({api_key: apiKey, multi: true, ttl: 3600});
        unrestricted.status.should.equal(200, unrestricted.text);
        tokens.unrestricted = unrestricted.body.result;

        // tokens in this format are no longer issued, but stored ones keep working
        const admin = await testUtils.db.collection('members').findOne({api_key: apiKey}, {projection: {_id: 1}});
        tokens.app = crypto.randomBytes(20).toString('hex');
        await testUtils.db.collection('auth_tokens').insertOne({
            _id: tokens.app, ttl: 3600, ends: Math.round(Date.now() / 1000) + 3600, multi: true, owner: admin._id + "", app: [appId], endpoint: "", purpose: "reports test"
        });
    });

    after(async function() {
        await testUtils.db.collection('reports').deleteMany({apps: appId});
        await testUtils.db.collection('auth_tokens').deleteMany({_id: {$in: Object.values(tokens)}});
        if (appId) {
            await request.get('/i/apps/delete').query({api_key: apiKey, args: JSON.stringify({app_id: appId})});
        }
    });

    [["permission", "a token limited by permissions"], ["app", "a token limited to an app"]].forEach(function([name, title]) {
        describe(title, function() {
            const manage = 'A restricted token cannot manage or send reports';
            const render = 'A restricted token cannot render this report';
            const refusals = {
                create: [() => reportConfig("token-refused-" + uniq), manage],
                update: [() => Object.assign(reportConfig("token-changed-" + uniq), {_id: reportId}), manage],
                status: [() => ({[reportId]: false}), manage],
                send: [() => ({_id: reportId}), manage],
                preview: [() => ({_id: reportId}), render],
                pdf: [() => ({_id: reportId}), render],
                delete: [() => ({_id: reportId}), manage],
            };

            // every action starts from the one fixture report, whatever the previous one did
            beforeEach(async function() {
                await testUtils.db.collection('reports').deleteMany({apps: appId});
                await testUtils.db.collection('reports').insertOne(Object.assign({}, fixture));
            });

            Object.keys(refusals).forEach(function(action) {
                it('should be refused ' + action + ' and leave the stored reports unchanged', async function() {
                    const before = await storedReports();
                    before.length.should.equal(1);
                    const res = await call(action, {auth_token: tokens[name]}, refusals[action][0]());
                    res.status.should.equal(403, res.text);
                    res.body.result.should.equal(refusals[action][1]);
                    JSON.stringify(await storedReports()).should.equal(JSON.stringify(before));
                });
            });

            it('should still list reports', async function() {
                const res = await request.get('/o/reports/all').query({auth_token: tokens[name], app_id: appId});
                res.status.should.equal(200, res.text);
                res.body.map((report) => report._id).should.containEql(reportId);
            });
        });
    });

    [["api_key", "the api_key of the owner"], ["auth_token", "an unrestricted token"]].forEach(function([type, title]) {
        describe(title, function() {
            const ownTitle = "token-allowed-" + type + "-" + uniq;
            const credential = () => ({[type]: type === "api_key" ? apiKey : tokens.unrestricted});
            const own = async() => (await storedReports()).filter((report) => report.title.indexOf(ownTitle) === 0);
            let ownId = "";

            it('should create a report', async function() {
                const res = await call('create', credential(), reportConfig(ownTitle));
                res.status.should.equal(200, res.text);
                res.body.result.should.equal('Success');
                const stored = await own();
                stored.length.should.equal(1);
                ownId = stored[0]._id + "";
            });

            it('should update it', async function() {
                const res = await call('update', credential(), Object.assign(reportConfig(ownTitle + "-changed"), {_id: ownId}));
                res.status.should.equal(200, res.text);
                (await own())[0].title.should.equal(ownTitle + "-changed");
            });

            it('should change its status', async function() {
                const res = await call('status', credential(), {[ownId]: false});
                res.status.should.equal(200, res.text);
                (await own())[0].enabled.should.equal(false);
            });

            ['send', 'preview', 'pdf'].forEach(function(action) {
                it('should reach the report on ' + action, async function() {
                    const res = await call(action, credential(), {_id: ownId});
                    res.status.should.equal(200, res.text);
                    res.body.result.should.equal('No data to report');
                });
            });

            it('should delete it', async function() {
                const res = await call('delete', credential(), {_id: ownId});
                res.status.should.equal(200, res.text);
                (await own()).length.should.equal(0);
            });
        });
    });
});

/**
 * A dashboards report follows its owner's current access to the dashboard, not the
 * access they had when they created it.
 *
 * The dashboard's name is removed once the report exists: the dashboards plugin then
 * has nothing to render, so an allowed action answers without launching a renderer.
 */
describe('Testing Reports on a dashboard that is no longer shared', function() {
    const uniq = Date.now();
    const email = "reportsunshared" + uniq + "@mail.test";
    let apiKey = "";
    let appId = "";
    let memberApiKey = "";
    let memberId = "";
    let dashboardId = "";
    let report = null;

    /**
     * Call a report action on the fixture report
     * @param {string} action - action name
     * @param {string} key - api_key of the caller
     * @returns {Promise<object>} the response
     */
    function call(action, key) {
        return request.get('/i/reports/' + action).query({api_key: key, app_id: appId, args: JSON.stringify({_id: report._id + ""})});
    }

    /**
     * Change the stored dashboard
     * @param {object} update - update document
     * @returns {Promise<object>} update result
     */
    function updateDashboard(update) {
        return testUtils.db.collection('dashboards').updateOne({_id: testUtils.db.ObjectID(dashboardId)}, update);
    }

    before(async function() {
        apiKey = testUtils.get("API_KEY_ADMIN");
        appId = testUtils.get("APP_ID");
        const rights = {[appId]: {all: false, allowed: {reports: true}}};
        const member = await request.get('/i/users/create').query({
            api_key: apiKey,
            args: JSON.stringify({
                full_name: "reportsunshared" + uniq,
                username: "reportsunshared" + uniq,
                password: "p4ssw0rD!",
                email: email,
                permission: {_: {a: [], u: [[appId]]}, c: rights, r: rights, u: rights, d: rights}
            })
        });
        member.status.should.equal(200, member.text);
        memberApiKey = member.body.api_key;
        memberId = member.body._id;

        const dashboard = await request.get('/i/dashboards/create').query({api_key: apiKey, name: 'ReportsUnshared' + uniq, share_with: 'none'});
        dashboard.status.should.equal(200, dashboard.text);
        dashboardId = dashboard.body + "";
        await updateDashboard({$set: {share_with: "selected-users", shared_email_view: [email]}});

        const title = "unshared-" + uniq;
        const config = {title: title, report_type: "dashboards", dashboards: dashboardId, emails: [email], frequency: "daily", timezone: "Etc/GMT", hour: 4, minute: 0, sendPdf: false};
        const created = await request.get('/i/reports/create').query({api_key: memberApiKey, app_id: appId, args: JSON.stringify(config)});
        created.status.should.equal(200, created.text);
        report = await testUtils.db.collection('reports').findOne({title: title});
        should.exist(report);
        await updateDashboard({$unset: {name: ""}});
    });

    after(async function() {
        if (report) {
            await testUtils.db.collection('reports').deleteOne({_id: report._id});
        }
        if (dashboardId) {
            await testUtils.db.collection('dashboards').deleteOne({_id: testUtils.db.ObjectID(dashboardId)});
        }
        if (memberId) {
            await request.get('/i/users/delete').query({api_key: apiKey, args: JSON.stringify({user_ids: [memberId]})});
        }
    });

    ['send', 'preview', 'pdf'].forEach(function(action) {
        it('should reach the report on ' + action + ' while the dashboard is shared', async function() {
            const res = await call(action, memberApiKey);
            res.status.should.equal(200, res.text);
            res.body.result.should.equal('No data to report from other plugins');
        });
    });

    it('should stop sharing the dashboard', async function() {
        await updateDashboard({$set: {share_with: "none", shared_email_view: []}});
        const res = await request.get('/o/dashboards').query({api_key: memberApiKey, dashboard_id: dashboardId});
        res.body.should.have.property('dashboard_access_denied', true);
    });

    ['send', 'preview', 'pdf'].forEach(function(action) {
        it('should refuse ' + action + ' once the dashboard is not shared', async function() {
            const res = await call(action, memberApiKey);
            res.status.should.equal(401, res.text);
        });
    });

    it('should not send it for a global admin either, since it is sent as its owner', async function() {
        const res = await call('send', apiKey);
        res.status.should.equal(200, res.text);
        res.body.result.should.startWith('Report not sent');
    });

    it('should keep the report as it was', async function() {
        const stored = await testUtils.db.collection('reports').findOne({_id: report._id});
        JSON.stringify(stored).should.equal(JSON.stringify(report));
    });
});
