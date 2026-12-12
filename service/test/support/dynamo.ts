// An in-process DynamoDB for tests and local development: dynalite, plus a
// shim for TransactWriteItems, which dynalite does not implement. The shim
// runs a transaction's writes one by one, serialised with other transactions,
// and undoes the earlier writes if a condition fails, so it is atomic as far
// as single-process tests can tell.

import type { AddressInfo } from 'node:net';
import { CreateTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  TransactWriteCommand,
  type TransactWriteCommandInput,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import dynalite from 'dynalite';
import type { Db } from '../../src/db/client.js';
import { createTableInput } from '../../src/db/table.js';

export interface LocalDynamo {
  db: Db;
  endpoint: string;
  close(): Promise<void>;
}

export async function startLocalDynamo(tableName = 'ndexed-test', port = 0): Promise<LocalDynamo> {
  const server = dynalite({ createTableMs: 0, deleteTableMs: 0, updateTableMs: 0 });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const client = new DynamoDBClient({
    endpoint,
    region: 'us-east-1',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  });
  await client.send(new CreateTableCommand(createTableInput(tableName)));
  const doc = DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } });
  installTransactionShim(doc);
  return {
    db: { doc, table: tableName },
    endpoint,
    close: async () => {
      client.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

type Send = (command: unknown) => Promise<Record<string, unknown>>;

function installTransactionShim(doc: DynamoDBDocumentClient) {
  const send = doc.send.bind(doc) as unknown as Send;
  let chain: Promise<unknown> = Promise.resolve();
  (doc as unknown as { send: Send }).send = (command: unknown) => {
    if (!(command instanceof TransactWriteCommand)) return send(command);
    const run = chain.then(() => transact(send, command.input));
    chain = run.catch(() => undefined);
    return run;
  };
}

async function transact(send: Send, input: TransactWriteCommandInput): Promise<Record<string, unknown>> {
  const items = input.TransactItems ?? [];
  const undo: { table: string; key: Record<string, unknown>; before: Record<string, unknown> | undefined }[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    let table: string;
    let key: Record<string, unknown>;
    let command: unknown;
    if (item.Put) {
      table = item.Put.TableName!;
      key = { PK: item.Put.Item!.PK, SK: item.Put.Item!.SK };
      command = new PutCommand(item.Put as never);
    } else if (item.Update) {
      table = item.Update.TableName!;
      key = item.Update.Key!;
      command = new UpdateCommand(item.Update as never);
    } else if (item.Delete) {
      table = item.Delete.TableName!;
      key = item.Delete.Key!;
      command = new DeleteCommand(item.Delete as never);
    } else {
      throw new Error('transaction shim: only Put, Update and Delete are supported');
    }
    const before = (await send(new GetCommand({ TableName: table, Key: key, ConsistentRead: true }))).Item as
      | Record<string, unknown>
      | undefined;
    try {
      await send(command);
    } catch (err) {
      for (const u of undo.reverse()) {
        await send(
          u.before ? new PutCommand({ TableName: u.table, Item: u.before }) : new DeleteCommand({ TableName: u.table, Key: u.key }),
        );
      }
      if (err instanceof Error && err.name === 'ConditionalCheckFailedException') {
        throw Object.assign(new Error('Transaction cancelled'), {
          name: 'TransactionCanceledException',
          CancellationReasons: items.map((_, j) => ({ Code: j === i ? 'ConditionalCheckFailed' : 'None' })),
        });
      }
      throw err;
    }
    undo.push({ table, key, before });
  }
  return {};
}
