export type LocalStorageBackend = "indexeddb" | "memory";

export interface LocalProjectRecord<TRig = unknown, TScene = unknown> {
  readonly id: string;
  readonly name: string;
  readonly sourceHash: string;
  readonly originalArtwork: Blob;
  readonly acceptedRig: TRig;
  readonly selectedMotion: string;
  readonly scene: TScene;
  readonly voiceRecording?: Blob;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface LocalProjectStore<TProject extends LocalProjectRecord> {
  readonly backend: LocalStorageBackend;
  put(project: TProject): Promise<void>;
  get(projectId: string): Promise<TProject | undefined>;
  list(): Promise<TProject[]>;
  delete(projectId: string): Promise<boolean>;
  clear(): Promise<void>;
  close(): void;
}

export interface LocalProjectStoreOptions {
  readonly indexedDBFactory?: IDBFactory | null;
  readonly databaseName?: string;
}

const DATABASE_VERSION = 1;
const PROJECT_STORE_NAME = "projects";

function cloneProject<TProject extends LocalProjectRecord>(project: TProject): TProject {
  return {
    ...structuredClone(project),
    originalArtwork: project.originalArtwork,
    voiceRecording: project.voiceRecording,
  };
}

function sortProjects<TProject extends LocalProjectRecord>(projects: TProject[]): TProject[] {
  return projects.sort(
    (left, right) => right.updatedAt - left.updatedAt || left.id.localeCompare(right.id),
  );
}

class MemoryProjectStore<TProject extends LocalProjectRecord>
  implements LocalProjectStore<TProject>
{
  readonly backend = "memory" as const;
  private readonly projects = new Map<string, TProject>();

  async put(project: TProject): Promise<void> {
    this.projects.set(project.id, cloneProject(project));
  }

  async get(projectId: string): Promise<TProject | undefined> {
    const project = this.projects.get(projectId);
    return project === undefined ? undefined : cloneProject(project);
  }

  async list(): Promise<TProject[]> {
    return sortProjects(Array.from(this.projects.values(), cloneProject));
  }

  async delete(projectId: string): Promise<boolean> {
    return this.projects.delete(projectId);
  }

  async clear(): Promise<void> {
    this.projects.clear();
  }

  close(): void {}
}

function requestResult<TResult>(request: IDBRequest<TResult>): Promise<TResult> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function transactionComplete(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction was aborted"));
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction failed"));
  });
}

function openProjectDatabase(factory: IDBFactory, databaseName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(databaseName, DATABASE_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(PROJECT_STORE_NAME)) {
        database.createObjectStore(PROJECT_STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Unable to open IndexedDB"));
  });
}

class IndexedDbProjectStore<TProject extends LocalProjectRecord>
  implements LocalProjectStore<TProject>
{
  readonly backend = "indexeddb" as const;
  private readonly database: Promise<IDBDatabase>;

  constructor(factory: IDBFactory, databaseName: string) {
    this.database = openProjectDatabase(factory, databaseName);
  }

  async put(project: TProject): Promise<void> {
    const database = await this.database;
    const transaction = database.transaction(PROJECT_STORE_NAME, "readwrite");
    const request = transaction.objectStore(PROJECT_STORE_NAME).put(cloneProject(project));
    await Promise.all([requestResult(request), transactionComplete(transaction)]);
  }

  async get(projectId: string): Promise<TProject | undefined> {
    const database = await this.database;
    const transaction = database.transaction(PROJECT_STORE_NAME, "readonly");
    const request = transaction.objectStore(PROJECT_STORE_NAME).get(projectId);
    const [project] = await Promise.all([
      requestResult(request) as Promise<TProject | undefined>,
      transactionComplete(transaction),
    ]);
    return project === undefined ? undefined : cloneProject(project);
  }

  async list(): Promise<TProject[]> {
    const database = await this.database;
    const transaction = database.transaction(PROJECT_STORE_NAME, "readonly");
    const request = transaction.objectStore(PROJECT_STORE_NAME).getAll();
    const [projects] = await Promise.all([
      requestResult(request) as Promise<TProject[]>,
      transactionComplete(transaction),
    ]);
    return sortProjects(projects.map(cloneProject));
  }

  async delete(projectId: string): Promise<boolean> {
    if ((await this.get(projectId)) === undefined) {
      return false;
    }

    const database = await this.database;
    const transaction = database.transaction(PROJECT_STORE_NAME, "readwrite");
    const request = transaction.objectStore(PROJECT_STORE_NAME).delete(projectId);
    await Promise.all([requestResult(request), transactionComplete(transaction)]);
    return true;
  }

  async clear(): Promise<void> {
    const database = await this.database;
    const transaction = database.transaction(PROJECT_STORE_NAME, "readwrite");
    const request = transaction.objectStore(PROJECT_STORE_NAME).clear();
    await Promise.all([requestResult(request), transactionComplete(transaction)]);
  }

  close(): void {
    void this.database.then((database) => database.close()).catch(() => undefined);
  }
}

function browserIndexedDb(): IDBFactory | null {
  return typeof globalThis.indexedDB === "undefined" ? null : globalThis.indexedDB;
}

export function createLocalProjectStore<TProject extends LocalProjectRecord>(
  options: LocalProjectStoreOptions = {},
): LocalProjectStore<TProject> {
  const factory =
    options.indexedDBFactory === undefined ? browserIndexedDb() : options.indexedDBFactory;

  if (factory === null) {
    return new MemoryProjectStore<TProject>();
  }

  return new IndexedDbProjectStore<TProject>(
    factory,
    options.databaseName ?? "doodle-life-local-v1",
  );
}
