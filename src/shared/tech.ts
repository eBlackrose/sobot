/**
 * Technologies by name, with the other ways people write them. Used to see
 * that "Postgres" and "PostgreSQL" are the same thing, and to catch a resume
 * line naming a tool its job never used.
 * A leading "=" means: only in exactly this spelling, because it is also an
 * ordinary word ("go", "express", "spark").
 */
const LIST = `
JavaScript|JS|ECMAScript
TypeScript|TS
Python|Python3
=Go|Golang
=Rust
Java
Kotlin
=Swift
Ruby
=Rails|Ruby on Rails|RoR
PHP
Laravel
C++|CPP
C#|CSharp
.NET|dotnet|ASP.NET|.NET Core
Scala
Elixir
Clojure
Haskell
Solidity
SQL
React|React.js|ReactJS
React Native
Next.js|NextJS
Vue|Vue.js|VueJS
Nuxt|Nuxt.js
Angular|AngularJS
Svelte|SvelteKit
=Remix
Redux
Zustand
Tailwind|Tailwind CSS|TailwindCSS
Node.js|NodeJS|=Node
=Express|Express.js|ExpressJS
NestJS|Nest.js
=Deno
=Bun
Django
=Flask
FastAPI|Fast API
=Spring|Spring Boot|SpringBoot
GraphQL
tRPC
gRPC
WebSockets|WebSocket
WebRTC
PostgreSQL|Postgres|PSQL
MySQL
SQLite
SQL Server|MSSQL
MongoDB|Mongo
Redis
DynamoDB
Cassandra
Elasticsearch|Elastic Search
OpenSearch
ClickHouse
Snowflake
BigQuery
Redshift
Databricks
Supabase
Firebase|Firestore
Prisma
Kafka
RabbitMQ
Celery
=Temporal
Airflow
=Spark|Apache Spark|PySpark
Hadoop
dbt
AWS|Amazon Web Services
GCP|Google Cloud|Google Cloud Platform
Azure
=Lambda|AWS Lambda
=ECS|Amazon ECS
=EKS|Amazon EKS
S3|Amazon S3
CloudFormation
Vercel
Cloudflare
Heroku
Docker
Kubernetes|K8s
=Helm
Terraform
Pulumi
Ansible
Jenkins
GitHub Actions
GitLab CI|GitLab CI/CD
CircleCI
Argo CD|ArgoCD
Datadog
Grafana
Prometheus
Sentry
OpenTelemetry
Nginx
Linux
Selenium
Cypress
Playwright
Jest
Vitest
Pytest
PyTorch
TensorFlow
Keras
scikit-learn|sklearn
pandas
NumPy
Hugging Face|HuggingFace
LangChain
LangGraph
LlamaIndex|Llama Index
OpenAI|OpenAI API
Anthropic|Claude API|=Claude
Gemini
Llama
Mistral
Bedrock|AWS Bedrock|Amazon Bedrock
Vertex AI|VertexAI
SageMaker
LLM|LLMs|large language model|large language models
=RAG|retrieval-augmented generation|retrieval augmented generation
Pinecone
Weaviate
Qdrant
Chroma|ChromaDB
pgvector
vector database|vector databases|vector DB|vector store|vector stores|vector search
embeddings
fine-tuning|fine tuning|finetuning
prompt engineering
=MCP|Model Context Protocol
AI agents|agentic
machine learning|=ML
deep learning
computer vision
=NLP|natural language processing
MLflow
MLOps
CUDA
vLLM
Stripe
Twilio
Shopify
Salesforce
Figma
Webpack
=Vite
Electron
Flutter
CI/CD|continuous integration
REST API|REST APIs|RESTful|RESTful API|RESTful APIs|=REST
microservices|microservice
OAuth|OAuth2|OAuth 2.0
SOC 2|SOC2
HIPAA
`;

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const TECH = LIST.trim()
  .split('\n')
  .map((l) => {
    const names = l.split('|');
    const exact = names.filter((n) => n.startsWith('=')).map((n) => esc(n.slice(1)));
    const loose = names.filter((n) => !n.startsWith('=')).map(esc);
    const re = (xs: string[], flags: string) => (xs.length ? new RegExp(`(?<![A-Za-z0-9+#.])(?:${xs.join('|')})(?![A-Za-z0-9+#]|-to-)`, flags) : undefined);
    return { name: names[0].replace('=', ''), names: names.map((n) => n.replace('=', '').toLowerCase()), loose: re(loose, 'i'), exact: re(exact, '') };
  });

/** Using the first always means using the second: Next.js is React, Django is Python. */
const MEANS: Record<string, string[]> = {
  TypeScript: ['JavaScript'], 'Next.js': ['React'], 'React Native': ['React'], Nuxt: ['Vue'], NestJS: ['Node.js'], Express: ['Node.js'],
  Django: ['Python'], Flask: ['Python'], FastAPI: ['Python'], Rails: ['Ruby'], Laravel: ['PHP'], Spring: ['Java'],
  PostgreSQL: ['SQL'], MySQL: ['SQL'], SQLite: ['SQL'], 'SQL Server': ['SQL'], pgvector: ['vector database', 'PostgreSQL'], Pinecone: ['vector database'], Weaviate: ['vector database'], Qdrant: ['vector database'], Chroma: ['vector database'],
  Lambda: ['AWS'], ECS: ['AWS'], EKS: ['AWS', 'Kubernetes'], S3: ['AWS'], CloudFormation: ['AWS'], DynamoDB: ['AWS'], Bedrock: ['AWS', 'LLM'], SageMaker: ['AWS'], BigQuery: ['GCP'], 'Vertex AI': ['GCP'],
  Helm: ['Kubernetes'], 'Argo CD': ['Kubernetes'], 'GitHub Actions': ['CI/CD'], 'GitLab CI': ['CI/CD'], CircleCI: ['CI/CD'],
  RAG: ['LLM'], LangChain: ['LLM'], LangGraph: ['LLM'], LlamaIndex: ['LLM'], OpenAI: ['LLM'], Anthropic: ['LLM'], vLLM: ['LLM'], 'prompt engineering': ['LLM'],
};

/** The technologies named in a text, each once, under one name. */
export const techIn = (text: string): string[] => TECH.filter((t) => t.loose?.test(text) || t.exact?.test(text)).map((t) => t.name);

/** The same, plus what those technologies always include. For reading what a person has really done. */
export const techShown = (text: string): string[] => {
  const named = techIn(text);
  return [...new Set([...named, ...named.flatMap((n) => MEANS[n] ?? []).flatMap((n) => [n, ...(MEANS[n] ?? [])])])];
};

/** Is this the name of one technology, as opposed to a phrase? */
export const isTech = (term: string) => TECH.some((x) => x.names.includes(term.trim().toLowerCase()));

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9+#.]+/g, ' ').replace(/\.(?= |$)/g, '').trim();

/** Is this term in the text, in any of its usual spellings? */
export function mentions(text: string, term: string): boolean {
  // "PostgreSQL" is covered by "Postgres", but a longer phrase ("React performance tuning") is not covered by "React".
  const known = TECH.find((x) => x.names.includes(term.trim().toLowerCase()));
  if (known) return techShown(text).includes(known.name);
  const t = squash(term);
  return !!t && ` ${squash(text)} `.includes(` ${t} `);
}

/** One name for each term, duplicates in other spellings removed. */
export function uniqueTerms(terms: string[]): string[] {
  const out: string[] = [];
  for (const t of terms.map((x) => x.trim()).filter(Boolean)) if (!out.some((o) => mentions(o, t) && mentions(t, o))) out.push(t);
  return out;
}
