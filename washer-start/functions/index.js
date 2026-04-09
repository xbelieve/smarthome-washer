/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

'use strict';

const functions = require('firebase-functions');
const {smarthome} = require('actions-on-google');
const {google} = require('googleapis');
const util = require('util');
const admin = require('firebase-admin');
// Initialize Firebase
admin.initializeApp();
const getFirebaseRef = () => admin.database().ref('/');
// Initialize Homegraph
const auth = new google.auth.GoogleAuth({
  scopes: ['https://www.googleapis.com/auth/homegraph'],
});
const homegraph = google.homegraph({
  version: 'v1',
  auth: auth,
});
// Hardcoded user ID
const USER_ID = '123';
const WASHER_ID = 'washer';
const DEFAULT_WASHER_STATE = {
  OnOff: {on: false},
  RunCycle: {dummy: false},
  StartStop: {
    isPaused: false,
    isRunning: false,
  },
};

const isValidResponseUrl = (value) => {
  return typeof value === 'string' &&
    value.trim() !== '' &&
    value !== 'undefined' &&
    value !== 'null';
};

const escapeHtml = (value) => value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const renderLoginPage = (responseurl) => {
  if (!isValidResponseUrl(responseurl)) {
    return `
    <html>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <body>
        <p>Missing account linking callback URL.</p>
        <p>
          Start this flow again from Google Home or your Google Assistant app.
        </p>
      </body>
    </html>
  `;
  }

  return `
    <html>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <body>
        <form action="/login" method="post">
          <input type="hidden"
            name="responseurl" value="${escapeHtml(responseurl)}" />
          <button type="submit" style="font-size:14pt">
            Link this service to Google
          </button>
        </form>
      </body>
    </html>
  `;
};

exports.login = functions.https.onRequest((request, response) => {
  if (request.method === 'GET') {
    functions.logger.log('Requesting login page');
    const responseurl = request.query.responseurl;
    const statusCode = isValidResponseUrl(responseurl) ? 200 : 400;
    response.status(statusCode).send(renderLoginPage(responseurl));
  } else if (request.method === 'POST') {
    // Here, you should validate the user account.
    // In this sample, we do not do that.
    const responseurl = request.body && request.body.responseurl;
    if (!isValidResponseUrl(responseurl)) {
      functions.logger.warn('Missing responseurl during account linking POST');
      return response.status(400).send('Missing account linking callback URL.');
    }

    const decodedResponseUrl = decodeURIComponent(responseurl);
    if (!isValidResponseUrl(decodedResponseUrl)) {
      functions.logger.warn(
          'Invalid decoded responseurl during account linking POST');
      return response.status(400).send('Invalid account linking callback URL.');
    }

    functions.logger.log(`Redirect to ${decodedResponseUrl}`);
    return response.redirect(decodedResponseUrl);
  } else {
    // Unsupported method
    return response.status(405).send('Method Not Allowed');
  }
});

exports.fakeauth = functions.https.onRequest((request, response) => {
  const responseurl = util.format('%s?code=%s&state=%s',
      decodeURIComponent(request.query.redirect_uri), 'xxxxxx',
      request.query.state);
  functions.logger.log(`Set redirect as ${responseurl}`);
  return response.redirect(
      `/login?responseurl=${encodeURIComponent(responseurl)}`);
});

exports.faketoken = functions.https.onRequest((request, response) => {
  const grantType = request.query.grant_type ?
    request.query.grant_type : request.body.grant_type;
  const secondsInDay = 86400; // 60 * 60 * 24
  const HTTP_STATUS_OK = 200;
  functions.logger.log(`Grant type ${grantType}`);

  let obj;
  if (grantType === 'authorization_code') {
    obj = {
      token_type: 'bearer',
      access_token: '123access',
      refresh_token: '123refresh',
      expires_in: secondsInDay,
    };
  } else if (grantType === 'refresh_token') {
    obj = {
      token_type: 'bearer',
      access_token: '123access',
      expires_in: secondsInDay,
    };
  }
  response.status(HTTP_STATUS_OK)
      .json(obj);
});

const app = smarthome();

const buildSyncResponse = (requestId) => ({
  requestId: requestId,
  payload: {
    agentUserId: USER_ID,
    devices: [{
      id: WASHER_ID,
      type: 'action.devices.types.WASHER',
      traits: [
        'action.devices.traits.OnOff',
        'action.devices.traits.StartStop',
      ],
      name: {
        defaultNames: ['Smart Home Washer'],
        name: 'Smart Washer',
        nicknames: ['Washer'],
      },
      willReportState: false,
      roomHint: 'Laundry room',
      deviceInfo: {
        manufacturer: 'allenxhome',
        model: 'washer-start',
        hwVersion: '1.0',
        swVersion: '1.0',
      },
      attributes: {
        pausable: true,
      },
    }],
  },
});

const getWasherState = async () => {
  const snapshot = await getFirebaseRef().child(WASHER_ID).once('value');
  const state = snapshot.val();

  if (!state) {
    return DEFAULT_WASHER_STATE;
  }

  return {
    OnOff: {
      on: Boolean(state.OnOff && state.OnOff.on),
    },
    RunCycle: {
      dummy: Boolean(state.RunCycle && state.RunCycle.dummy),
    },
    StartStop: {
      isPaused: Boolean(state.StartStop && state.StartStop.isPaused),
      isRunning: Boolean(state.StartStop && state.StartStop.isRunning),
    },
  };
};

const toQueryState = (washerState) => ({
  online: true,
  on: washerState.OnOff.on,
  isPaused: washerState.StartStop.isPaused,
  isRunning: washerState.StartStop.isRunning,
});

const saveWasherState = async (washerState) => {
  await getFirebaseRef().child(WASHER_ID).set(washerState);
};

app.onSync((body) => {
  return buildSyncResponse(body.requestId);
});

const queryFirebase = async (deviceId) => {
  if (deviceId !== WASHER_ID) {
    return null;
  }

  return getWasherState();
};

// eslint-disable-next-line
const queryDevice = async (deviceId) => {
  const data = await queryFirebase(deviceId);
  if (!data) {
    return {
      online: false,
    };
  }

  return toQueryState(data);
};

app.onQuery(async (body) => {
  const devices = body.inputs[0].payload.devices;
  const payload = {};

  for (const device of devices) {
    payload[device.id] = await queryDevice(device.id);
  }

  return {
    requestId: body.requestId,
    payload: {
      devices: payload,
    },
  };
});

const updateDevice = async (execution, deviceId) => {
  if (deviceId !== WASHER_ID) {
    return {
      ids: [deviceId],
      status: 'ERROR',
      errorCode: 'deviceNotFound',
    };
  }

  const washerState = await getWasherState();

  switch (execution.command) {
    case 'action.devices.commands.OnOff':
      washerState.OnOff.on = Boolean(execution.params.on);
      if (!washerState.OnOff.on) {
        washerState.StartStop.isRunning = false;
        washerState.StartStop.isPaused = false;
      }
      break;
    case 'action.devices.commands.StartStop':
      washerState.StartStop.isRunning = Boolean(execution.params.start);
      washerState.StartStop.isPaused = false;
      washerState.OnOff.on = washerState.StartStop.isRunning ||
        washerState.OnOff.on;
      if (!washerState.StartStop.isRunning) {
        washerState.StartStop.isPaused = false;
      }
      break;
    case 'action.devices.commands.PauseUnpause':
      washerState.StartStop.isPaused = Boolean(execution.params.pause);
      washerState.StartStop.isRunning = washerState.StartStop.isPaused ?
        false : washerState.OnOff.on;
      break;
    default:
      return {
        ids: [deviceId],
        status: 'ERROR',
        errorCode: 'functionNotSupported',
      };
  }

  await saveWasherState(washerState);

  return {
    ids: [deviceId],
    status: 'SUCCESS',
    states: toQueryState(washerState),
  };
};

app.onExecute(async (body) => {
  const commands = [];

  for (const input of body.inputs) {
    for (const command of input.payload.commands) {
      for (const execution of command.execution) {
        for (const device of command.devices) {
          commands.push(await updateDevice(execution, device.id));
        }
      }
    }
  }

  return {
    requestId: body.requestId,
    payload: {
      commands: commands,
    },
  };
});

app.onDisconnect((body, headers) => {
  functions.logger.log('User account unlinked from Google Assistant');
  // Return empty response
  return {};
});

exports.smarthome = functions.https.onRequest(app);

exports.requestsync = functions.https.onRequest(async (request, response) => {
  response.set('Access-Control-Allow-Origin', '*');
  functions.logger.info(`Request SYNC for user ${USER_ID}`);

  try {
    await homegraph.devices.requestSync({
      requestBody: {
        agentUserId: USER_ID,
      },
    });
    response.status(200).send('Request SYNC sent');
  } catch (err) {
    functions.logger.error('Request SYNC failed', err);
    response.status(500).send('Request SYNC failed');
  }
});

/**
 * Send a REPORT STATE call to the homegraph when data for any device id
 * has been changed.
 */
exports.reportstate = functions.database.ref('{deviceId}').onWrite(
    async (change, context) => {
      functions.logger.info('Firebase write event triggered Report State');

      // TODO: Get latest state and call HomeGraph API
    });

