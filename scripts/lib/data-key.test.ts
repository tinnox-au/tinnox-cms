import { describe, expect, it } from 'vitest';
import {
  matchesPattern,
  readTemplate,
  refusals,
  resolveResources,
  textOf,
} from './cloudformation.test-support.ts';
import { type Yaml, type YamlMap, isMap, listOf, mapOf } from './workflow-yaml.ts';

// Board card CMS-192. Nothing here reaches AWS: these tests read the templates as they are
// written. What CloudFormation, KMS and EventBridge make of them is the owner's list of checks
// in infra/aws/README.md.

// The account number and key ids below are the placeholders of AWS's documentation, not ours.
const KEY_ID = '1234abcd-12ab-34cd-56ef-1234567890ab';
const KEY_ARN = `arn:aws:kms:us-west-2:111122223333:key/${KEY_ID}`;
const OTHER_KEY_ID = '0987dcba-09fe-87dc-65ba-ab0987654321';
const OTHER_KEY_ARN = `arn:aws:kms:us-west-2:111122223333:key/${OTHER_KEY_ID}`;
const SYDNEY_KEY_ARN = `arn:aws:kms:ap-southeast-2:111122223333:key/${KEY_ID}`;

const ALICE = {
  type: 'IAMUser',
  principalId: 'EX_PRINCIPAL_ID',
  arn: 'arn:aws:iam::111122223333:user/Alice',
  accountId: '111122223333',
  accessKeyId: 'EXAMPLE_KEY_ID',
  userName: 'Alice',
};

/**
 * AWS's sample CloudTrail entries of the three calls, as its documentation gives them on
 * 29 December 2026 (the first example of each page):
 * https://docs.aws.amazon.com/kms/latest/developerguide/ct-disablekey.html
 * https://docs.aws.amazon.com/kms/latest/developerguide/ct-schedule-key-deletion.html
 * https://docs.aws.amazon.com/kms/latest/developerguide/ct-put-key-policy.html
 */
const SAMPLES: Record<string, Record<string, unknown>> = {
  DisableKey: {
    eventVersion: '1.02',
    userIdentity: ALICE,
    eventTime: '2014-11-04T00:52:43Z',
    eventSource: 'kms.amazonaws.com',
    eventName: 'DisableKey',
    awsRegion: 'us-east-1',
    sourceIPAddress: '192.0.2.0',
    userAgent: 'AWS Internal',
    requestParameters: { keyId: KEY_ID },
    responseElements: { keyId: KEY_ARN },
    requestID: '12345126-30d5-4b28-98b9-9153da559963',
    eventID: 'abcde202-ba1a-467c-b4ba-f729d45ae521',
    readOnly: false,
    resources: [{ ARN: KEY_ARN, accountId: '111122223333' }],
    eventType: 'AwsApiCall',
    recipientAccountId: '111122223333',
  },
  ScheduleKeyDeletion: {
    eventVersion: '1.08',
    userIdentity: ALICE,
    eventTime: '2021-03-23T18:58:30Z',
    eventSource: 'kms.amazonaws.com',
    eventName: 'ScheduleKeyDeletion',
    awsRegion: 'us-east-1',
    sourceIPAddress: '192.0.2.0',
    userAgent: 'AWS Internal',
    requestParameters: { pendingWindowInDays: 20, keyId: KEY_ID },
    responseElements: {
      keyId: KEY_ARN,
      keyState: 'PendingDeletion',
      deletionDate: 'Apr 12, 2021 18:58:30 PM',
    },
    requestID: 'ee408f36-ea01-422b-ac14-b0f147c68334',
    eventID: '3c4226b0-1e81-48a8-a333-7fa5f3cbd118',
    readOnly: false,
    resources: [{ accountId: '111122223333', type: 'AWS::KMS::Key', ARN: KEY_ARN }],
    eventType: 'AwsApiCall',
    recipientAccountId: '111122223333',
  },
  PutKeyPolicy: {
    eventVersion: '1.08',
    userIdentity: ALICE,
    eventTime: '2022-09-01T20:06:16Z',
    eventSource: 'kms.amazonaws.com',
    eventName: 'PutKeyPolicy',
    awsRegion: 'us-west-2',
    sourceIPAddress: '192.0.2.0',
    userAgent: 'AWS Internal',
    requestParameters: {
      keyId: KEY_ID,
      policyName: 'default',
      policy:
        '{\n  "Version" : "2012-10-17",\n  "Id" : "key-default-1",\n  "Statement" : [ {\n    "Sid" : "Enable IAM User Permissions",\n    "Effect" : "Allow",\n    "Principal" : {\n      "AWS" : "arn:aws:iam::111122223333:root"\n    },\n    "Action" : "kms:*",\n    "Resource" : "*"\n  } ]\n}',
      bypassPolicyLockoutSafetyCheck: false,
    },
    responseElements: null,
    requestID: '7bb906fa-dc21-4350-b65c-808ff0f72f55',
    eventID: 'c217db1f-903f-4a2f-8f88-9580182d6313',
    readOnly: false,
    resources: [{ accountId: '111122223333', type: 'AWS::KMS::Key', ARN: KEY_ARN }],
    eventType: 'AwsApiCall',
    managementEvent: true,
    recipientAccountId: '111122223333',
    eventCategory: 'Management',
  },
};

/** The event EventBridge gets from CloudTrail for a recorded call. */
const delivered = (record: Record<string, unknown>): Record<string, unknown> => ({
  version: '0',
  'detail-type': 'AWS API Call via CloudTrail',
  source: 'aws.kms',
  account: '111122223333',
  region: record['awsRegion'],
  resources: [],
  detail: record,
});

/** The record with `keyId` of its request replaced, or removed. */
const asked = (record: Record<string, unknown>, keyId?: string): Record<string, unknown> => {
  const { keyId: _typed, ...rest } = record['requestParameters'] as Record<string, unknown>;
  return { ...record, requestParameters: keyId === undefined ? rest : { ...rest, keyId } };
};

/** The pattern with the key's id and ARN where the template names the key. */
function forTheSampleKey(value: Yaml): Yaml {
  if (Array.isArray(value)) return value.map(forTheSampleKey);
  if (!isMap(value)) return value;
  if (value['Ref'] === 'DataKey') return KEY_ID;
  if (value['Fn::GetAtt'] === 'DataKey.Arn') return KEY_ARN;
  if ('Ref' in value || Object.keys(value).some((key) => key.startsWith('Fn::'))) {
    throw new Error(`the pattern names something else than the key: ${JSON.stringify(value)}`);
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, forTheSampleKey(v)]));
}

const properties = (resources: YamlMap, name: string): YamlMap =>
  mapOf(mapOf(resources[name])['Properties']);

describe('the data key (infra/aws/data-key.yml)', () => {
  const template = readTemplate('infra/aws/data-key.yml');
  const given = { EnvironmentName: 'production', AlertEmail: 'alerts@example.com' };
  const resources = resolveResources(template, given);
  const key = mapOf(resources['DataKey']);
  const statements = listOf(mapOf(properties(resources, 'DataKey')['KeyPolicy'])['Statement']);

  it('is a symmetric key of one Region that rotates yearly and outlives its stack', () => {
    expect(key['Type']).toBe('AWS::KMS::Key');
    expect(key['DeletionPolicy']).toBe('RetainExceptOnCreate');
    expect(key['UpdateReplacePolicy']).toBe('Retain');
    const set = mapOf(key['Properties']);
    // No other property: Origin, for one, could make a key without key material.
    expect(Object.keys(set).sort()).toEqual([
      'BypassPolicyLockoutSafetyCheck',
      'Description',
      'EnableKeyRotation',
      'Enabled',
      'KeyPolicy',
      'KeySpec',
      'KeyUsage',
      'MultiRegion',
      'PendingWindowInDays',
    ]);
    expect(set['KeySpec']).toBe('SYMMETRIC_DEFAULT');
    expect(set['KeyUsage']).toBe('ENCRYPT_DECRYPT');
    expect(set['MultiRegion']).toBe('false');
    expect(set['Enabled']).toBe('true');
    expect(set['EnableKeyRotation']).toBe('true');
    // Yearly is what KMS does when no other period is named.
    expect(set['RotationPeriodInDays']).toBeUndefined();
    expect(set['PendingWindowInDays']).toBe('30');
    expect(set['BypassPolicyLockoutSafetyCheck']).toBe('false');
  });

  it('has an alias, and hands out its full ARN', () => {
    const alias = mapOf(resources['DataKeyAlias']);
    expect(alias['Type']).toBe('AWS::KMS::Alias');
    expect(mapOf(alias['Properties'])).toEqual({
      AliasName: { 'Fn::Sub': 'alias/tinnox-cms-${EnvironmentName}-data' },
      TargetKeyId: { Ref: 'DataKey' },
    });
    expect(mapOf(mapOf(template['Outputs'])['DataKeyArn'])['Value']).toEqual({
      'Fn::GetAtt': 'DataKey.Arn',
    });
  });

  it('must be told its environment', () => {
    expect(mapOf(mapOf(template['Parameters'])['EnvironmentName'])['Default']).toBeUndefined();
  });

  it('is made in Sydney or Melbourne only', () => {
    expect(refusals(template, given, 'ap-southeast-2')).toEqual([]);
    expect(refusals(template, given, 'ap-southeast-4')).toEqual([]);
    expect(refusals(template, given, 'us-east-1')).toHaveLength(1);
  });

  it('lets the account administer it through IAM, as SecretsKey does', () => {
    const secrets = properties(
      resolveResources(readTemplate('infra/aws/environment.yml')),
      'SecretsKey',
    );
    expect(statements[0]).toEqual(listOf(mapOf(secrets['KeyPolicy'])['Statement'])[0]);
    const root = mapOf(statements[0]);
    expect(root['Effect']).toBe('Allow');
    expect(root['Action']).toBe('kms:*');
    expect(root['Resource']).toBe('*');
    expect(mapOf(mapOf(root['Principal'])['AWS'])['Fn::Sub']).toMatch(
      /:iam::\$\{AWS::AccountId\}:root$/,
    );
  });

  it('refuses everyone a deletion that waits less than 30 days, and says nothing else', () => {
    expect(statements).toHaveLength(2);
    expect(statements[1]).toEqual({
      Sid: 'NoDeletionSoonerThan30Days',
      Effect: 'Deny',
      Principal: '*',
      Action: 'kms:ScheduleKeyDeletion',
      Resource: '*',
      Condition: { NumericLessThan: { 'kms:ScheduleKeyDeletionPendingWindowInDays': '30' } },
    });
  });

  describe('its alert', () => {
    const rule = properties(resources, 'AlertRule');
    const pattern = forTheSampleKey(rule['EventPattern'] ?? null);
    const matches = (record: Record<string, unknown>): boolean =>
      matchesPattern(pattern, delivered(record));

    it.each(Object.keys(SAMPLES))("matches AWS's sample of %s on this key", (call) => {
      const sample = SAMPLES[call] ?? {};
      expect(matches(sample)).toBe(true);
      // What the caller typed may be the key's ARN, and either place alone is enough.
      expect(matches(asked(sample, KEY_ARN))).toBe(true);
      expect(matches({ ...sample, resources: undefined })).toBe(true);
      expect(matches({ ...asked(sample, KEY_ARN), resources: undefined })).toBe(true);
      expect(matches(asked(sample))).toBe(true);
    });

    it.each(Object.keys(SAMPLES))('does not match %s on another key', (call) => {
      const sample = SAMPLES[call] ?? {};
      const resource = { accountId: '111122223333', type: 'AWS::KMS::Key', ARN: OTHER_KEY_ARN };
      expect(matches({ ...asked(sample, OTHER_KEY_ID), resources: [resource] })).toBe(false);
      expect(matches({ ...asked(sample, OTHER_KEY_ARN), resources: [resource] })).toBe(false);
    });

    it('does not match another call on this key, or another service', () => {
      const sample = SAMPLES['DisableKey'] ?? {};
      for (const eventName of [
        'EnableKey',
        'CancelKeyDeletion',
        'GenerateDataKey',
        'DescribeKey',
      ]) {
        expect(matches({ ...sample, eventName })).toBe(false);
      }
      expect(matches({ ...sample, eventSource: 's3.amazonaws.com' })).toBe(false);
      expect(matchesPattern(pattern, { ...delivered(sample), source: 'aws.s3' })).toBe(false);
      expect(
        matchesPattern(pattern, {
          ...delivered(sample),
          'detail-type': 'AWS Service Event via CloudTrail',
        }),
      ).toBe(false);
    });

    it('is enabled and mails a topic of its own, to an address that must be given', () => {
      expect(mapOf(resources['AlertRule'])['Type']).toBe('AWS::Events::Rule');
      expect(mapOf(resources['AlertTopicEmail'])['Type']).toBe('AWS::SNS::Subscription');
      // No other property: EventBusName, for one, would take the rule off CloudTrail's events.
      expect(Object.keys(rule).sort()).toEqual(['Description', 'EventPattern', 'State', 'Targets']);
      expect(rule['State']).toBe('ENABLED');
      expect(listOf(rule['Targets'])).toEqual([{ Id: 'alert-topic', Arn: { Ref: 'AlertTopic' } }]);
      expect(properties(resources, 'AlertTopicEmail')).toEqual({
        TopicArn: { Ref: 'AlertTopic' },
        Protocol: 'email',
        Endpoint: 'alerts@example.com',
      });
      const email = mapOf(mapOf(template['Parameters'])['AlertEmail']);
      expect(email['Default']).toBeUndefined();
      expect(new RegExp(textOf(email['AllowedPattern'])).test('')).toBe(false);
    });

    it('does not encrypt the topic', () => {
      expect(mapOf(resources['AlertTopic'])['Type']).toBe('AWS::SNS::Topic');
      expect(Object.keys(properties(resources, 'AlertTopic'))).toEqual(['TopicName']);
    });

    it('lets only the rule publish', () => {
      expect(mapOf(resources['AlertTopicPolicy'])['Type']).toBe('AWS::SNS::TopicPolicy');
      const policy = properties(resources, 'AlertTopicPolicy');
      expect(policy['Topics']).toEqual([{ Ref: 'AlertTopic' }]);
      expect(listOf(mapOf(policy['PolicyDocument'])['Statement'])).toEqual([
        {
          Sid: 'TheAlertRulePublishes',
          Effect: 'Allow',
          Principal: { Service: 'events.amazonaws.com' },
          Action: 'sns:Publish',
          Resource: { Ref: 'AlertTopic' },
          Condition: { ArnEquals: { 'aws:SourceArn': { 'Fn::GetAtt': 'AlertRule.Arn' } } },
        },
        {
          Sid: 'NoPersonOrRolePublishes',
          Effect: 'Deny',
          Principal: '*',
          Action: 'sns:Publish',
          Resource: { Ref: 'AlertTopic' },
          Condition: { Bool: { 'aws:PrincipalIsAWSService': 'false' } },
        },
      ]);
    });
  });
});

describe('DataKeyArn in environment.yml and database.yml', () => {
  const environment = readTemplate('infra/aws/environment.yml');
  const database = readTemplate('infra/aws/database.yml');
  const withKey = { EnvironmentName: 'production', DataKeyArn: SYDNEY_KEY_ARN };
  const mailed = { ...withKey, AlarmEmail: 'alarms@example.com' };

  /** The key of each of the four places, undefined where the property is absent. */
  const keys = (given: Record<string, string>): Record<string, Yaml | undefined> => {
    const server = resolveResources(environment, given);
    const disks = listOf(properties(server, 'Server')['BlockDeviceMappings']);
    const rds = properties(resolveResources(database, given), 'Database');
    return {
      dataDisk: properties(server, 'DataVolume')['KmsKeyId'],
      systemDisk: mapOf(mapOf(disks[0])['Ebs'])['KmsKeyId'],
      database: rds['KmsKeyId'],
      masterPassword: rds['MasterUserSecret'],
    };
  };

  it.each([
    ['environment.yml', environment],
    ['database.yml', database],
  ])('%s takes a full key ARN or nothing, and nothing by default', (_name, template) => {
    const parameter = mapOf(mapOf(template['Parameters'])['DataKeyArn']);
    expect(parameter['Type']).toBe('String');
    expect(parameter['Default']).toBe('');
    const accepts = (value: string): boolean =>
      new RegExp(textOf(parameter['AllowedPattern'])).test(value);
    expect(accepts('')).toBe(true);
    expect(accepts(SYDNEY_KEY_ARN)).toBe(true);
    expect(accepts(SYDNEY_KEY_ARN.replace('ap-southeast-2', 'ap-southeast-4'))).toBe(true);
    expect(accepts(KEY_ID)).toBe(false);
    expect(accepts('alias/tinnox-cms-production-data')).toBe(false);
    expect(
      accepts('arn:aws:kms:ap-southeast-2:111122223333:alias/tinnox-cms-production-data'),
    ).toBe(false);
    // Not a key of another Region either, nor a multi-Region key, nor anything after the ARN.
    expect(accepts(KEY_ARN)).toBe(false);
    expect(accepts(SYDNEY_KEY_ARN.replace('ap-southeast-2', 'ap-southeast-1'))).toBe(false);
    expect(accepts(SYDNEY_KEY_ARN.replace(KEY_ID, `mrk-${KEY_ID.replaceAll('-', '')}`))).toBe(
      false,
    );
    expect(accepts(`${SYDNEY_KEY_ARN}/x`)).toBe(false);
  });

  it('leaves the four places without a key when it is empty', () => {
    expect(keys({})).toEqual({
      dataDisk: undefined,
      systemDisk: undefined,
      database: undefined,
      masterPassword: undefined,
    });
    // Nothing of the stacks that exist names the parameter or what depends on it.
    for (const template of [environment, database]) {
      const resolved = resolveResources(template);
      expect(JSON.stringify(resolved)).not.toMatch(/DataKey|KmsKeyId|SnapshotsCreate/);
    }
  });

  it('changes these places and no other', () => {
    // So a new use of HasDataKey that would change or replace a part of the test stacks fails.
    const differing = (before: Yaml | undefined, after: Yaml | undefined, at = ''): string[] => {
      if (Array.isArray(before) && Array.isArray(after) && before.length === after.length) {
        return before.flatMap((item, index) => differing(item, after[index], `${at}[${index}]`));
      }
      if (isMap(before) && isMap(after)) {
        const names = [...new Set([...Object.keys(before), ...Object.keys(after)])];
        return names.flatMap((name) =>
          differing(before[name], after[name], at === '' ? name : `${at}.${name}`),
        );
      }
      return JSON.stringify(before) === JSON.stringify(after) ? [] : [at];
    };
    const changed = (template: YamlMap): string[] =>
      differing(
        resolveResources(template, { EnvironmentName: 'production' }),
        resolveResources(template, withKey),
      ).sort();
    expect(changed(environment)).toEqual([
      'DataVolume.Properties.KmsKeyId',
      'DatabaseLowSpaceAlarm',
      'Server.Properties.BlockDeviceMappings[0].Ebs.KmsKeyId',
      'SnapshotFailedAlarm',
      'SnapshotMissingAlarm',
      'SnapshotRole.Properties.Policies',
    ]);
    expect(changed(database)).toEqual([
      'Database.Properties.KmsKeyId',
      'Database.Properties.MasterUserSecret',
    ]);
  });

  it('uses it in all four places when it is set', () => {
    expect(keys(withKey)).toEqual({
      dataDisk: SYDNEY_KEY_ARN,
      systemDisk: SYDNEY_KEY_ARN,
      database: SYDNEY_KEY_ARN,
      masterPassword: { KmsKeyId: SYDNEY_KEY_ARN },
    });
  });

  it('keeps both disks and the database encrypted either way', () => {
    for (const given of [{}, withKey]) {
      const server = resolveResources(environment, given);
      const disks = listOf(properties(server, 'Server')['BlockDeviceMappings']);
      expect(disks).toHaveLength(1);
      expect(mapOf(mapOf(disks[0])['Ebs'])['Encrypted']).toBe('true');
      expect(properties(server, 'DataVolume')['Encrypted']).toBe('true');
      const rds = properties(resolveResources(database, given), 'Database');
      expect(rds['StorageEncrypted']).toBe('true');
      expect(rds['ManageMasterUserPassword']).toBe('true');
    }
  });

  it.each([
    ['environment.yml', environment, mailed],
    ['database.yml', database, withKey],
  ])('%s refuses a key for "test" and demands one for any other name', (_name, template, set) => {
    expect(refusals(template, {})).toEqual([]);
    expect(refusals(template, { EnvironmentName: 'test' })).toEqual([]);
    expect(refusals(template, set)).toEqual([]);
    const forTest = refusals(template, { ...set, EnvironmentName: 'test' });
    expect(forTest).toHaveLength(1);
    expect(forTest[0]).toContain('leave DataKeyArn empty');
    const without = refusals(template, { ...set, DataKeyArn: '' });
    expect(without).toHaveLength(1);
    expect(without[0]).toContain('needs its own key');
  });

  it('environment.yml demands AlarmEmail with a key', () => {
    const refused = refusals(environment, withKey);
    expect(refused).toHaveLength(1);
    expect(refused[0]).toContain('AlarmEmail is required');
  });

  describe('the snapshot role', () => {
    const role = (given: Record<string, string>): YamlMap =>
      properties(resolveResources(environment, given), 'SnapshotRole');

    it('has no policy of its own without a key', () => {
      expect('Policies' in role({})).toBe(false);
      // The key decides, and nothing else that is set.
      expect('Policies' in role({ AlarmEmail: 'alarms@example.com' })).toBe(false);
      expect(role(withKey)['Policies']).toEqual(role(mailed)['Policies']);
      expect(role({})['ManagedPolicyArns']).toEqual(role(mailed)['ManagedPolicyArns']);
    });

    it('may use this key and no other, and grant it only to an AWS service', () => {
      expect(role(mailed)['Policies']).toEqual([
        {
          PolicyName: 'data-key',
          PolicyDocument: {
            Version: '2012-10-17',
            Statement: [
              {
                Sid: 'SnapshotsUnderTheDataKey',
                Effect: 'Allow',
                Action: [
                  'kms:Decrypt',
                  'kms:DescribeKey',
                  'kms:GenerateDataKey*',
                  'kms:ReEncrypt*',
                ],
                Resource: SYDNEY_KEY_ARN,
              },
              {
                Sid: 'GrantsForAwsServicesOnly',
                Effect: 'Allow',
                Action: 'kms:CreateGrant',
                Resource: SYDNEY_KEY_ARN,
                Condition: { Bool: { 'kms:GrantIsForAWSResource': 'true' } },
              },
            ],
          },
        },
      ]);
    });
  });

  describe('the alarms for the nightly snapshot', () => {
    // The names are those of AWS's documentation, read on 29 December 2026:
    // https://docs.aws.amazon.com/ebs/latest/userguide/monitor-dlm-cw-metrics.html
    const common = {
      Namespace: 'AWS/EBS',
      Dimensions: [{ Name: 'DLMPolicyId', Value: { Ref: 'DailySnapshots' } }],
      Statistic: 'Sum',
      Period: '3600',
      AlarmActions: [{ Ref: 'AlarmTopic' }],
    };

    it('do not exist without a key', () => {
      for (const AlarmEmail of ['', 'alarms@example.com']) {
        const resources = resolveResources(environment, { AlarmEmail });
        expect(resources['SnapshotFailedAlarm']).toBeUndefined();
        expect(resources['SnapshotMissingAlarm']).toBeUndefined();
      }
    });

    it.each([
      [
        'a failed snapshot',
        'SnapshotFailedAlarm',
        {
          MetricName: 'SnapshotsCreateFailed',
          EvaluationPeriods: '1',
          Threshold: '0',
          ComparisonOperator: 'GreaterThanThreshold',
          TreatMissingData: 'notBreaching',
        },
      ],
      [
        'no finished snapshot in 28 hours, no number included',
        'SnapshotMissingAlarm',
        {
          MetricName: 'SnapshotsCreateCompleted',
          EvaluationPeriods: '28',
          Threshold: '1',
          ComparisonOperator: 'LessThanThreshold',
          TreatMissingData: 'breaching',
        },
      ],
    ])('mail the alarm topic for %s', (_case, name, expected) => {
      const resources = resolveResources(environment, mailed);
      expect(mapOf(resources['DailySnapshots'])['Type']).toBe('AWS::DLM::LifecyclePolicy');
      expect(mapOf(resources['AlarmTopic'])['Type']).toBe('AWS::SNS::Topic');
      expect(mapOf(resources[name])['Type']).toBe('AWS::CloudWatch::Alarm');
      const { AlarmName, AlarmDescription, ...rest } = properties(resources, name);
      expect(AlarmName).toBeDefined();
      expect(AlarmDescription).toBeDefined();
      // Every property: ActionsEnabled, for one, could silence the alarm.
      expect(rest).toEqual({ ...common, ...expected });
    });
  });

  describe('the database low-space alarm', () => {
    it('does not exist without a key, even with an e-mail address', () => {
      for (const AlarmEmail of ['', 'alarms@example.com']) {
        const resources = resolveResources(environment, { AlarmEmail });
        expect(resources['DatabaseLowSpaceAlarm']).toBeUndefined();
      }
    });

    it('mails on three periods below 5 GiB free and on recovery', () => {
      const resources = resolveResources(environment, mailed);
      const alarm = mapOf(resources['DatabaseLowSpaceAlarm']);
      expect(alarm['Type']).toBe('AWS::CloudWatch::Alarm');
      expect(alarm['Condition']).toBe('HasDataKey');
      const rds = properties(resolveResources(database, withKey), 'Database');
      const identifier = rds['DBInstanceIdentifier'];
      expect(identifier).toEqual({ 'Fn::Sub': 'tinnox-cms-${EnvironmentName}' });
      const { AlarmName, AlarmDescription, ...rest } = mapOf(alarm['Properties']);
      expect(AlarmName).toBeDefined();
      expect(AlarmDescription).toBeDefined();
      expect(rest).toEqual({
        Namespace: 'AWS/RDS',
        MetricName: 'FreeStorageSpace',
        Dimensions: [{ Name: 'DBInstanceIdentifier', Value: identifier }],
        Statistic: 'Average',
        Period: '300',
        EvaluationPeriods: '3',
        DatapointsToAlarm: '3',
        Threshold: '5368709120',
        ComparisonOperator: 'LessThanThreshold',
        TreatMissingData: 'missing',
        AlarmActions: [{ Ref: 'AlarmTopic' }],
        OKActions: [{ Ref: 'AlarmTopic' }],
      });
    });
  });
});
