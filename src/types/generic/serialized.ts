import type Model from '../../Model';
import type { DataProperties } from './data-properties';

export type Serialized<T> =
    T extends null | undefined ? T :
        T extends Model ? SerializedFields<DataProperties<T>> : T;

type SerializedFields<T> = {
    [K in keyof T]: SerializedField<T[K]>;
};

type SerializedField<T> =
    T extends Model ? Serialized<T> :
        T extends readonly unknown[]
            ? { -readonly [K in keyof T]: Serialized<T[K]> }
            : T;
