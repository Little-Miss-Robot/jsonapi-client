import type { ClientInterface } from './contracts/ClientInterface';
import type { EventBusInterface } from './contracts/EventBusInterface';
import type { MacroRegistryInterface } from './contracts/MacroRegistryInterface';
import type { QueryBuilderInterface } from './contracts/QueryBuilderInterface';
import type Model from './Model';
import type { TDataGateFunction } from './types/data-gate-function';
import type { TEventMap } from './types/event-bus';
import type { TFilterOperator } from './types/filter-operator';
import type { TNullable } from './types/generic/nullable';
import type { TJsonApiResponse } from './types/json-api-response';
import type { TMapper } from './types/mapper';
import type { TQueryBuilderGroupingFunction } from './types/query-builder-grouping-function';
import type { TQueryParams, TQueryParamValue } from './types/query-params';
import type { TResultSetMeta } from './types/resultset-meta';
import InvalidResponseError from './errors/InvalidResponseError';
import config from './facades/config';
import ResponseModel from './ResponseModel';
import ResultSet from './ResultSet';
import { isJsonApiResponse } from './typeguards/isJsonApiResponse';
import { isRawResponse } from './typeguards/isRawResponse';
import { isResponseWithErrors } from './typeguards/isResponseWithErrors';
import { cloneSearchParams, makeSearchParams } from './utils/http';
import { getHref } from './utils/links';
import { get } from './utils/object';

/**
 * This class provides an easy-to-use interface to build queries
 */
export default class QueryBuilder<T extends Model> implements QueryBuilderInterface<T> {
    /**
     * The locale in which we're going to query the entries
     * @private
     */
    private locale?: string;

    /**
     * The HTTP client
     * @private
     */
    private readonly client: ClientInterface;

    /**
     * The event bus to use when emitting events
     * @private
     */
    private readonly events: EventBusInterface<TEventMap>;

    /**
     * The macro registry to use
     * @private
     */
    private readonly macros: MacroRegistryInterface;

    /**
     * The mapping function to use when we received the response
     * @private
     */
    private readonly mapper: TMapper<Promise<T>>;

    /**
     * The endpoint to query
     * @private
     */
    private readonly endpoint: string;

    /**
     * The registered query params
     * @private
     */
    private readonly queryParams: TQueryParams;

    /**
     * @private
     */
    private pageLimit: TNullable<number> = null;

    /**
     * @private
     */
    private pageOffset: TNullable<number> = null;

    /**
     * @private
     */
    private dataGate: TNullable<TDataGateFunction> = null;

    /**
     * The cache policy to pass to the client once the query executes
     * @private
     */
    private cachePolicy: 'force-cache' | 'no-store' = 'force-cache';

    /**
     * The last used filter group id, increments with each use of a filter-method to generate a unique filter group name
     * @private
     */
    private lastFilterGroupId: number = 0;

    /**
     * The current filter group name
     * @private
     */
    private currentFilterGroupName: TNullable<string> = null;

    /**
     * The received response
     * @private
     */
    private response!: TJsonApiResponse;

    /**
     * @param client
     * @param events
     * @param macros
     * @param endpoint
     * @param mapper
     */
    constructor(
        client: ClientInterface,
        events: EventBusInterface<TEventMap>,
        macros: MacroRegistryInterface,
        endpoint: string,
        mapper: TMapper<Promise<T>>,
    ) {
        this.client = client;
        this.events = events;
        this.macros = macros;
        this.endpoint = endpoint;
        this.mapper = mapper;
        this.queryParams = {};
    }

    /**
     * Executes a macro
     * @param name
     * @param args
     */
    public macro(name: string, ...args: unknown[]): this {
        this.macros.execute(name, this, args);
        return this;
    }

    /**
     * @param gateFunction
     */
    public gate(gateFunction: TDataGateFunction): this {
        this.dataGate = gateFunction;
        return this;
    }

    /**
     * Disables caching on the request
     */
    public noCache(): this {
        this.cachePolicy = 'no-store';
        return this;
    }

    /**
     * Forces caching on the request
     */
    public cache(): this {
        this.cachePolicy = 'force-cache';
        return this;
    }

    /**
     * Sets the locale of the query
     * @param locale
     */
    public setLocale(locale: string): this {
        this.locale = locale;
        return this;
    }

    /**
     * Registers one query param
     * @param name
     * @param value
     */
    public param(name: string, value: TQueryParamValue): this {
        this.queryParams[name] = value;
        this.events.emit('paramAdded', { queryBuilder: this, name, value });
        return this;
    }

    /**
     * Registers multiple query params
     * @param params
     */
    public params(params: TQueryParams): this {
        Object.keys(params).forEach((key) => {
            this.param(key, params[key]);
        });
        return this;
    }

    /**
     * Adds a where filter to the query
     * @param path
     * @param operator
     * @param value
     */
    public where(path: string, operator: TFilterOperator, value: TNullable<TQueryParamValue> = null): this {
        const groupName = this.createFilterGroupName();
        this.assignFilterGroupToCurrentFilterGroup(groupName);

        this.param(`filter[${groupName}][condition][path]`, path);
        this.param(`filter[${groupName}][condition][operator]`, operator);

        if (value === null) {
            if (operator === 'IS NULL' || operator === 'IS NOT NULL') {
                return this;
            }

            throw new TypeError(`Value given was null, while the given operator ${operator} expects string or array of strings`);
        }

        if (
            (operator === 'BETWEEN' || operator === 'NOT BETWEEN')
            && (!Array.isArray(value) || value.length !== 2)
        ) {
            throw new TypeError(`Operator ${operator} expects an array with exactly 2 items`);
        }

        // Check for IN, NOT IN, BETWEEN and NOT BETWEEN operators (which use an array to pass values)
        if (operator === 'IN' || operator === 'NOT IN' || operator === 'BETWEEN' || operator === 'NOT BETWEEN') {
            // Is value already an array?
            if (Array.isArray(value)) {
                // Pass it directly!
                this.param(`filter[${groupName}][condition][value]`, value);
                return this;
            }

            // If not an array, make it an array
            this.param(`filter[${groupName}][condition][value]`, [value as string]);
            return this;
        }

        // If the value is passed is an array, but none of the array operators was used
        if (Array.isArray(value)) {
            // I guess we'll just join the values so it's a string
            this.param(`filter[${groupName}][condition][value]`, value.join(''));
            return this;
        }

        // Value is a string, just pass it as a singular param
        this.param(`filter[${groupName}][condition][value]`, value);
        return this;
    }

    /**
     * Adds a whereIn filter for multiple values to the query
     * @param path
     * @param values
     */
    public whereIn(path: string, values: string[] | number[]): this {
        this.where(path, 'IN', values);
        return this;
    }

    /**
     * Adds a whereNotIn filter for multiple values to the query
     * @param path
     * @param values
     */
    public whereNotIn(path: string, values: string[] | number[]): this {
        this.where(path, 'NOT IN', values);
        return this;
    }

    /**
     * Adds a whereIsNull filter to the query
     * @param path
     */
    public whereIsNull(path: string): this {
        this.where(path, 'IS NULL');
        return this;
    }

    /**
     * @param path
     */
    public whereIsNotNull(path: string): this {
        this.where(path, 'IS NOT NULL');
        return this;
    }

    /**
     * Registers includes (as described by JSON:API)
     * @param includes
     */
    public include(includes: string[]): this {
        if (includes.length) {
            this.param('jsonapi_include', 1);
            this.param('include', includes.join(','));
        }
        return this;
    }

    /**
     * Limits the results to a certain amount
     * @param amount
     */
    public limit(amount: number): this {
        this.pageLimit = amount;
        this.param('page[limit]', amount);
        return this;
    }

    /**
     * Paginates the results
     * @param page
     * @param perPage
     */
    paginate(page: number, perPage: number): this {
        const offset = Math.max(page - 1, 0) * perPage;
        this.pageOffset = offset;
        this.param('page[offset]', offset);
        this.limit(perPage);
        return this;
    }

    /**
     * Sorts the results
     * @param path
     * @param direction
     */
    public sort(path: string, direction: 'asc' | 'desc' = 'asc'): this {
        const groupName = this.createFilterGroupName();
        this.param(`sort[${groupName}][path]`, path);
        this.param(`sort[${groupName}][direction]`, direction);
        return this;
    }

    /**
     * Groups query filters by a certain operator (or | and)
     * @param operator
     * @param groupingFunction
     */
    public group(operator: 'or' | 'and', groupingFunction: TQueryBuilderGroupingFunction<T>): this {
        const currentFilterGroupName = this.currentFilterGroupName;
        const newGroupName = this.createFilterGroupName();
        this.assignFilterGroupToCurrentFilterGroup(newGroupName);
        this.currentFilterGroupName = newGroupName;
        this.param(`filter[${this.currentFilterGroupName}][group][conjunction]`, operator.toUpperCase());
        groupingFunction(this);
        this.currentFilterGroupName = currentFilterGroupName;
        return this;
    }

    /**
     * Creates a unique filter group name
     * @private
     */
    private createFilterGroupName(): string {
        this.lastFilterGroupId = this.lastFilterGroupId + 1;
        return `g${this.lastFilterGroupId}`;
    }

    /**
     * Assigns a filter group to the current filter group by name
     * @param groupName
     * @private
     */
    private assignFilterGroupToCurrentFilterGroup(groupName: string) {
        if (this.currentFilterGroupName) {
            this.param(`filter[${groupName}][condition][memberOf]`, this.currentFilterGroupName);
        }
    }

    /**
     * Builds the URL
     * @param path
     * @private
     */
    private buildUrl(path: string): string {
        const queryString = (makeSearchParams(this.queryParams)).toString();
        return `${this.locale ? `${this.locale}/` : ''}${path}${queryString ? `?${queryString}` : ''}`;
    }

    /**
     * Executes the query (GET)
     */
    private async performGetRequest(path: string) {
        return await this.client.get(path, {
            cache: this.cachePolicy,
        });
    }

    /**
     * Fetches the endpoint and uses the raw response to pass to the mapper
     */
    public async getRaw(): Promise<T> {
        const url = this.buildUrl(this.endpoint);
        const response = await this.performGetRequest(url);

        if (!isRawResponse(response)) {
            throw new InvalidResponseError(url);
        }

        if (!this.mapper) {
            throw new Error('No mapper');
        }

        return await this.mapper(new ResponseModel(response));
    }

    /**
     * Maps and returns all entries (paginated) in the response
     */
    public async get(): Promise<ResultSet<T>> {
        let start = performance.now();
        const url = this.buildUrl(this.endpoint);
        const response = await this.performGetRequest(url);

        if (isResponseWithErrors(response)) {
            const firstError = response.errors[0];
            throw new InvalidResponseError(`${firstError.title} (status: ${firstError.status}): ${firstError.detail}`);
        }

        if (!isJsonApiResponse(response)) {
            throw new InvalidResponseError(
                'Couldn\'t verify the response as a valid JSON:API response. Potentially this is not a JSON:API resource or the JSON:API has a version mismatch (expected 1.0)',
            );
        }

        this.response = response;

        const queryDuration = performance.now() - start;
        start = performance.now();

        const responseModels = this.response.data.map((entry: unknown) => new ResponseModel(entry));

        if (!this.mapper) {
            throw new Error('No mapper');
        }

        const resultSet = new ResultSet<T>();

        let itemCountExcludedByGate = 0;
        for await (const item of responseModels) {
            if (this.dataGate && !this.dataGate(item)) {
                itemCountExcludedByGate++;
                continue;
            }
            const mapped = await this.mapper(item);
            resultSet.push(mapped);
        }

        const mappingDuration = performance.now() - start;

        let meta: TResultSetMeta = {
            query: {
                url,
                params: this.queryParams,
            },
            performance: {
                query: queryDuration,
                mapping: mappingDuration,
            },
            excludedByGate: itemCountExcludedByGate,
        };

        if (this.response.links) {
            meta = {
                ...meta,
                links: this.response.links,
            };
        }

        if (this.response.meta) {
            const count = get<number | null>(this.response.meta, config().get('itemsCountPath'), null);
            meta = {
                ...meta,
                count,
                pages: count !== null && this.pageLimit ? Math.ceil(count / this.pageLimit) : null,
                perPage: count !== null && this.pageLimit ? this.pageLimit : null,
                original: this.response.meta,
            };
        }

        resultSet.setMeta(meta);

        return resultSet;
    }

    /**
     * Maps and returns all entries across all pages
     */
    public async all(batchSize: number = 50): Promise<ResultSet<T>> {
        this.paginate(1, batchSize);

        let resultSet = await this.get();

        let next = resultSet.meta.links?.next;

        while (next) {
            const href = getHref(next);

            const nextResult = await this.clone().fromUrl(href).get();

            resultSet = resultSet.concat(nextResult);

            next = nextResult.meta.links?.next;
        }

        resultSet.setMeta({
            ...resultSet.meta,
            count: resultSet.length,
            pages: 1,
            perPage: resultSet.length,
            links: {},
            original: resultSet.meta.original,
        });

        return resultSet;
    }

    /**
     * Gets and maps the first item from the query
     */
    public async first(): Promise<T> {
        return (await this.get()).get(0);
    }

    /**
     * Gets a single entry by UUID
     * @param uuid
     */
    public async find(uuid: string | number): Promise<T> {
        this.events.emit('preFind', { queryBuilder: this, uuid });

        if (!this.mapper) {
            throw new Error('No mapper');
        }

        const response = await this.performGetRequest(this.buildUrl(`${this.endpoint}/${uuid}`));

        if (isResponseWithErrors(response)) {
            const firstError = response.errors[0];
            throw new InvalidResponseError(`${firstError.title} (status: ${firstError.status}): ${firstError.detail}`);
        }

        if (!isJsonApiResponse(response)) {
            throw new InvalidResponseError(
                'Couldn\'t verify the response as a valid JSON:API response. Potentially this is not a JSON:API resource or the JSON:API has a version mismatch (expected 1.0)',
            );
        }

        this.response = response;

        const mapped = this.mapper(new ResponseModel(this.response.data));

        this.events.emit('postFind', { queryBuilder: this, uuid, result: mapped });

        return mapped;
    }

    /**
     * Generates as string from the QueryBuilder
     */
    public toString(): string {
        return this.buildUrl(this.endpoint);
    }

    /**
     * Returns a new query builder with the same endpoint, mapper, and all query
     * configuration. Does not copy the last-fetched `response` from get/find
     */
    public clone(): QueryBuilder<T> {
        const cloned = new QueryBuilder<T>(
            this.client,
            this.events,
            this.macros,
            this.endpoint,
            this.mapper,
        );

        cloned.params(cloneSearchParams(this.queryParams));

        cloned.locale = this.locale;
        cloned.pageLimit = this.pageLimit;
        cloned.pageOffset = this.pageOffset;
        cloned.dataGate = this.dataGate;
        cloned.cachePolicy = this.cachePolicy;
        cloned.lastFilterGroupId = this.lastFilterGroupId;
        cloned.currentFilterGroupName = this.currentFilterGroupName;

        return cloned;
    }

    /**
     * @param url
     */
    public fromUrl(url: URL | string) {
        if (typeof url === 'string') {
            url = new URL(url);
        }

        const params = url.searchParams;
        const paramsObject = Object.fromEntries(params.entries());

        this.params(paramsObject);

        return this;
    }
}
