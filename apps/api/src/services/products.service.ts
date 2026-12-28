import type { AuthContext } from "@openbase/authorization";
import {
  parseFeatureFlagsFromEnv,
  type BulkEditProductsPreviewRequest,
  type BulkEditProductsPreviewResponse,
  type BulkEditProductsRequest,
  type BulkEditProductsResponse,
  type BulkUpdateProductStatusRequest,
  type BulkUpdateProductStatusResponse,
  type CreateProductListingRequest,
  type CreateProductRequest,
  type CreateProductVariantInput,
  type DeleteWithUnlinkQuery,
  type FeatureFlags,
  type ListProductsResponse,
  type ListStorageVariantsResponse,
  type ProductDetailResponse,
  type ProductListing,
  type ProductListQuery,
  type ProductSummary,
  type ProductVariant,
  type StorageVariantsQuery,
  type UpdateProductListingRequest,
  type UpdateProductRequest,
  type UpdateProductVariantRequest,
} from "@openbase/contracts";
import type { DbClient } from "@openbase/database";
import {
  bulkEditProductsOperation,
  bulkUpdateProductStatusOperation,
  previewBulkEditProductsOperation,
} from "./products/bulk-edit";
import {
  createProductListingOperation,
  deleteProductListingOperation,
  updateProductListingOperation,
} from "./products/listings";
import {
  createProductOperation,
  deleteProductOperation,
  duplicateProductOperation,
  updateProductOperation,
} from "./products/product-mutations";
import {
  getProductDetailOperation,
  listProductsOperation,
} from "./products/queries";
import { listStorageVariantsOperation } from "./products/storage-variants";
import {
  createVariantOperation,
  deleteVariantOperation,
  updateVariantOperation,
} from "./products/variant-mutations";

export interface ProductsService {
  listProducts(
    auth: AuthContext,
    query: ProductListQuery,
  ): Promise<ListProductsResponse>;
  listStorageVariants(
    auth: AuthContext,
    query: StorageVariantsQuery,
  ): Promise<ListStorageVariantsResponse>;
  getProductDetail(
    auth: AuthContext,
    id: string,
  ): Promise<ProductDetailResponse>;
  createProduct(
    auth: AuthContext,
    input: CreateProductRequest,
    correlationId?: string,
  ): Promise<ProductSummary>;
  updateProduct(
    auth: AuthContext,
    id: string,
    input: UpdateProductRequest,
  ): Promise<ProductSummary>;
  bulkUpdateProductStatus(
    auth: AuthContext,
    input: BulkUpdateProductStatusRequest,
  ): Promise<BulkUpdateProductStatusResponse>;
  previewBulkEditProducts(
    auth: AuthContext,
    input: BulkEditProductsPreviewRequest,
  ): Promise<BulkEditProductsPreviewResponse>;
  bulkEditProducts(
    auth: AuthContext,
    input: BulkEditProductsRequest,
    idempotencyKey?: string,
  ): Promise<BulkEditProductsResponse>;
  duplicateProduct(auth: AuthContext, id: string): Promise<ProductSummary>;
  deleteProduct(
    auth: AuthContext,
    id: string,
    options?: DeleteWithUnlinkQuery,
  ): Promise<void>;
  createVariant(
    auth: AuthContext,
    productId: string,
    input: CreateProductVariantInput,
  ): Promise<ProductVariant>;
  updateVariant(
    auth: AuthContext,
    productId: string,
    variantId: string,
    input: UpdateProductVariantRequest,
  ): Promise<ProductVariant>;
  deleteVariant(
    auth: AuthContext,
    productId: string,
    variantId: string,
    options?: DeleteWithUnlinkQuery,
  ): Promise<void>;
  createListing(
    auth: AuthContext,
    variantId: string,
    input: CreateProductListingRequest,
  ): Promise<ProductListing>;
  updateListing(
    auth: AuthContext,
    variantId: string,
    listingId: string,
    input: UpdateProductListingRequest,
  ): Promise<ProductListing>;
  deleteListing(
    auth: AuthContext,
    variantId: string,
    listingId: string,
  ): Promise<void>;
}

export function createDrizzleProductsService(
  db: DbClient,
  options?: {
    readonly getFeatureFlags?: () => FeatureFlags;
  },
): ProductsService {
  const getFeatureFlags =
    options?.getFeatureFlags ?? (() => parseFeatureFlagsFromEnv(process.env));

  return {
    listProducts: (auth, query) => listProductsOperation(db, auth, query),
    listStorageVariants: (auth, query) =>
      listStorageVariantsOperation(db, getFeatureFlags, auth, query),
    getProductDetail: (auth, id) => getProductDetailOperation(db, auth, id),
    createProduct(auth, input) {
      return createProductOperation(
        db,
        getFeatureFlags,
        (a, id) => this.getProductDetail(a, id),
        auth,
        input,
      );
    },
    updateProduct(auth, id, input) {
      return updateProductOperation(
        db,
        (a, pid) => this.getProductDetail(a, pid),
        auth,
        id,
        input,
      );
    },
    bulkUpdateProductStatus: (auth, input) =>
      bulkUpdateProductStatusOperation(db, auth, input),
    duplicateProduct(auth, id) {
      return duplicateProductOperation(
        db,
        (a, pid) => this.getProductDetail(a, pid),
        auth,
        id,
      );
    },
    deleteProduct: (auth, id, options) =>
      deleteProductOperation(db, auth, id, options),
    createVariant(auth, productId, input) {
      return createVariantOperation(
        db,
        getFeatureFlags,
        (a, pid) => this.getProductDetail(a, pid),
        auth,
        productId,
        input,
      );
    },
    updateVariant(auth, productId, variantId, input) {
      return updateVariantOperation(
        db,
        getFeatureFlags,
        (a, pid) => this.getProductDetail(a, pid),
        auth,
        productId,
        variantId,
        input,
      );
    },
    deleteVariant: (auth, productId, variantId, options) =>
      deleteVariantOperation(db, auth, productId, variantId, options),
    createListing: (auth, variantId, input) =>
      createProductListingOperation(
        db,
        getFeatureFlags,
        auth,
        variantId,
        input,
      ),
    updateListing: (auth, variantId, listingId, input) =>
      updateProductListingOperation(
        db,
        getFeatureFlags,
        auth,
        variantId,
        listingId,
        input,
      ),
    deleteListing: (auth, variantId, listingId) =>
      deleteProductListingOperation(db, auth, variantId, listingId),
    previewBulkEditProducts: (auth, input) =>
      previewBulkEditProductsOperation(db, getFeatureFlags, auth, input),
    bulkEditProducts: (auth, input, idempotencyKey) =>
      bulkEditProductsOperation(
        db,
        getFeatureFlags,
        auth,
        input,
        idempotencyKey,
      ),
  };
}
