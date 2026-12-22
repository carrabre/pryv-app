// Web has no device-bound native keystore: secrets live only in this page session.
const secrets = new Map<string, string>();

export const loadSecret = async (name: string): Promise<string | null> => secrets.get(name) ?? null;
export const saveSecret = async (name: string, value: string) => {
  secrets.set(name, value);
};
export const deleteSecret = async (name: string) => {
  secrets.delete(name);
};
