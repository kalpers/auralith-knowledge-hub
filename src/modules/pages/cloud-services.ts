import type { ShapeIcon } from "./content-options";

// Built-in cloud service libraries (Phase 22 D1 to D3). Each service is drawn with one of our own
// category icons and named in plain text. No vendor logo, color or artwork is used: product names
// only say which service a shape stands for. They are trademarks of their owners.

export const VENDORS = {
  aws: "AWS",
  azure: "Azure",
  microsoft: "Microsoft",
  databricks: "Databricks",
  snowflake: "Snowflake",
  gcp: "Google Cloud",
  kubernetes: "Kubernetes",
} as const;
export type Vendor = keyof typeof VENDORS;
export const VENDOR_KEYS = Object.keys(VENDORS) as Vendor[];

/**
 * Each vendor's brand color, for its service icons and its swatch in the palette (owner, 2026-12-14,
 * changing Phase 22 C1). `globals.css` holds the same values for the screen; a test keeps them alike.
 */
export const VENDOR_COLORS: Record<Vendor, string> = {
  aws: "#ff9900",
  azure: "#0078d4",
  microsoft: "#7fba00",
  databricks: "#ff3621",
  snowflake: "#29b5e8",
  gcp: "#4285f4",
  kubernetes: "#326ce5",
};

/**
 * How much of the brand color a vendor's name above its icon takes; the rest is the text color, so
 * the name stays readable (4.5:1) in light and dark mode. `content.css` mixes the same.
 */
export const TAG_BRAND_SHARE = 0.55;

/** `color` mixed with `other`, `share` of the first: as CSS `color-mix(in srgb, ...)` does. */
export function mixColors(color: string, other: string, share: number): string {
  const parts = (hex: string) => [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
  const [a, b] = [parts(color), parts(other)];
  return `#${a.map((value, index) => Math.round(value * share + b[index] * (1 - share)).toString(16).padStart(2, "0")).join("")}`;
}

/** Each vendor's services: key, name, and the category icon it is drawn with. */
const LIBRARIES: Record<Vendor, [key: string, name: string, icon: ShapeIcon][]> = {
  aws: [
    ["ec2", "EC2", "virtualMachine"],
    ["lambda", "Lambda", "function"],
    ["ecs", "ECS", "containerImage"],
    ["eks", "EKS", "cluster"],
    ["fargate", "Fargate", "containerImage"],
    ["s3", "S3", "storage"],
    ["ebs", "EBS", "disk"],
    ["efs", "EFS", "fileShare"],
    ["rds", "RDS", "database"],
    ["aurora", "Aurora", "database"],
    ["dynamodb", "DynamoDB", "documentStore"],
    ["elasticache", "ElastiCache", "cache"],
    ["redshift", "Redshift", "warehouse"],
    ["athena", "Athena", "table"],
    ["glue", "Glue", "pipeline"],
    ["emr", "EMR", "cluster"],
    ["kinesis", "Kinesis", "stream"],
    ["msk", "MSK", "stream"],
    ["sqs", "SQS", "queue"],
    ["sns", "SNS", "topic"],
    ["eventbridge", "EventBridge", "eventBus"],
    ["step-functions", "Step Functions", "workflow"],
    ["api-gateway", "API Gateway", "api"],
    ["cloudfront", "CloudFront", "contentDelivery"],
    ["route-53", "Route 53", "nameService"],
    ["vpc", "VPC", "network"],
    ["elb", "Elastic Load Balancing", "loadBalancer"],
    ["iam", "IAM", "identity"],
    ["cognito", "Cognito", "user"],
    ["kms", "KMS", "key"],
    ["secrets-manager", "Secrets Manager", "key"],
    ["waf", "WAF", "firewall"],
    ["cloudwatch", "CloudWatch", "monitoring"],
    ["sagemaker", "SageMaker", "model"],
    ["bedrock", "Bedrock", "ai"],
  ],
  azure: [
    ["virtual-machines", "Virtual Machines", "virtualMachine"],
    ["functions", "Functions", "function"],
    ["app-service", "App Service", "app"],
    ["aks", "AKS", "cluster"],
    ["container-apps", "Container Apps", "containerImage"],
    ["blob-storage", "Blob Storage", "storage"],
    ["data-lake-storage", "Data Lake Storage", "lake"],
    ["files", "Files", "fileShare"],
    ["sql-database", "SQL Database", "database"],
    ["cosmos-db", "Cosmos DB", "documentStore"],
    ["cache-for-redis", "Cache for Redis", "cache"],
    ["synapse", "Synapse Analytics", "warehouse"],
    ["data-factory", "Data Factory", "pipeline"],
    ["event-hubs", "Event Hubs", "stream"],
    ["service-bus", "Service Bus", "queue"],
    ["event-grid", "Event Grid", "eventBus"],
    ["logic-apps", "Logic Apps", "workflow"],
    ["api-management", "API Management", "api"],
    ["front-door", "Front Door", "contentDelivery"],
    ["application-gateway", "Application Gateway", "loadBalancer"],
    ["load-balancer", "Load Balancer", "loadBalancer"],
    ["virtual-network", "Virtual Network", "network"],
    ["dns", "DNS", "nameService"],
    ["firewall", "Firewall", "firewall"],
    ["key-vault", "Key Vault", "key"],
    ["monitor", "Monitor", "monitoring"],
    ["machine-learning", "Machine Learning", "model"],
    ["openai", "OpenAI", "ai"],
    ["databricks", "Azure Databricks", "notebook"],
  ],
  microsoft: [
    ["microsoft-365", "Microsoft 365", "app"],
    ["teams", "Teams", "chat"],
    ["sharepoint", "SharePoint", "documents"],
    ["exchange-online", "Exchange Online", "email"],
    ["onedrive", "OneDrive", "fileShare"],
    ["entra-id", "Entra ID", "identity"],
    ["intune", "Intune", "device"],
    ["defender", "Defender", "shield"],
    ["purview", "Purview", "catalog"],
    ["power-bi", "Power BI", "dashboard"],
    ["power-apps", "Power Apps", "app"],
    ["power-automate", "Power Automate", "workflow"],
    ["fabric", "Fabric", "warehouse"],
    ["onelake", "OneLake", "lake"],
    ["dynamics-365", "Dynamics 365", "app"],
  ],
  databricks: [
    ["workspace", "Workspace", "app"],
    ["notebook", "Notebook", "notebook"],
    ["job", "Job", "schedule"],
    ["lakeflow-pipeline", "Lakeflow pipeline", "pipeline"],
    ["cluster", "Cluster", "cluster"],
    ["sql-warehouse", "SQL Warehouse", "warehouse"],
    ["unity-catalog", "Unity Catalog", "catalog"],
    ["delta-table", "Delta table", "table"],
    ["volume", "Volume", "fileShare"],
    ["mlflow", "MLflow", "model"],
    ["model-serving", "Model Serving", "ai"],
    ["vector-search", "Vector Search", "documentStore"],
    ["dashboard", "Dashboard", "dashboard"],
    ["delta-sharing", "Delta Sharing", "share"],
  ],
  snowflake: [
    ["account", "Account", "cloud"],
    ["warehouse", "Virtual Warehouse", "warehouse"],
    ["database", "Database", "database"],
    ["schema", "Schema", "schema"],
    ["table", "Table", "table"],
    ["dynamic-table", "Dynamic Table", "table"],
    ["iceberg-table", "Iceberg Table", "lake"],
    ["stage", "Stage", "storage"],
    ["snowpipe", "Snowpipe", "pipeline"],
    ["stream", "Stream", "stream"],
    ["task", "Task", "schedule"],
    ["snowpark", "Snowpark", "function"],
    ["cortex", "Cortex", "ai"],
    ["streamlit", "Streamlit app", "app"],
    ["data-sharing", "Data Sharing", "share"],
    ["marketplace", "Marketplace", "catalog"],
  ],
  gcp: [
    ["compute-engine", "Compute Engine", "virtualMachine"],
    ["cloud-run", "Cloud Run", "containerImage"],
    ["cloud-functions", "Cloud Functions", "function"],
    ["gke", "GKE", "cluster"],
    ["cloud-storage", "Cloud Storage", "storage"],
    ["cloud-sql", "Cloud SQL", "database"],
    ["spanner", "Spanner", "database"],
    ["firestore", "Firestore", "documentStore"],
    ["bigtable", "Bigtable", "table"],
    ["bigquery", "BigQuery", "warehouse"],
    ["dataflow", "Dataflow", "pipeline"],
    ["dataproc", "Dataproc", "cluster"],
    ["pub-sub", "Pub/Sub", "topic"],
    ["composer", "Composer", "workflow"],
    ["vertex-ai", "Vertex AI", "ai"],
    ["load-balancing", "Load Balancing", "loadBalancer"],
    ["cloud-cdn", "Cloud CDN", "contentDelivery"],
    ["cloud-dns", "Cloud DNS", "nameService"],
    ["vpc", "VPC", "network"],
    ["iam", "IAM", "identity"],
    ["secret-manager", "Secret Manager", "key"],
    ["cloud-monitoring", "Cloud Monitoring", "monitoring"],
  ],
  kubernetes: [
    ["cluster", "Cluster", "cluster"],
    ["node", "Node", "server"],
    ["namespace", "Namespace", "namespace"],
    ["pod", "Pod", "containerImage"],
    ["deployment", "Deployment", "app"],
    ["statefulset", "StatefulSet", "database"],
    ["daemonset", "DaemonSet", "server"],
    ["job", "Job", "function"],
    ["cronjob", "CronJob", "schedule"],
    ["service", "Service", "network"],
    ["ingress", "Ingress", "loadBalancer"],
    ["configmap", "ConfigMap", "settings"],
    ["secret", "Secret", "key"],
    ["persistent-volume", "Persistent Volume", "disk"],
    ["persistent-volume-claim", "Persistent Volume Claim", "disk"],
    ["hpa", "Horizontal Pod Autoscaler", "scale"],
  ],
};

export type CloudService = { key: string; vendor: Vendor; name: string; icon: ShapeIcon };

/** Every service, by its key such as "aws.lambda". */
export const SERVICES: ReadonlyMap<string, CloudService> = new Map(
  VENDOR_KEYS.flatMap((vendor) =>
    LIBRARIES[vendor].map(([key, name, icon]) => [`${vendor}.${key}`, { key: `${vendor}.${key}`, vendor, name, icon }] as const),
  ),
);

export function isServiceKey(value: unknown): value is string {
  return typeof value === "string" && SERVICES.has(value);
}

/** A vendor's services, in the palette's order. */
export function servicesOf(vendor: Vendor): CloudService[] {
  return [...SERVICES.values()].filter((service) => service.vendor === vendor);
}

/** "Lambda (AWS)", for lists and exports. */
export function serviceName(key: string): string | undefined {
  const service = SERVICES.get(key);
  return service && `${service.name} (${VENDORS[service.vendor]})`;
}
