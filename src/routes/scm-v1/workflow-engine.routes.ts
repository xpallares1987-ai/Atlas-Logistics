/**
 * @file workflow-engine.routes.ts
 * @description SCM v1 kernel: Workflow engine definitions, versions and instances (slice 4).
 * Registered only by the scm-v1 plugin (../scm-v1.routes.ts), whose preHandler
 * refuses tenant-bound callers; do not register this module on its own.
 * @module @atlas/routes/scm-v1/workflow-engine
 */

import type { FastifyInstance } from "fastify";
import { actorFromRequest as extractActorFromRequest } from "../../lib/request-actor.js";
import {
  createWorkflowDefinition,
  createWorkflowDefinitionVersion,
  addTaskDefinitionToVersion,
  addDependencyDefinitionToVersion,
  publishWorkflowDefinitionVersion,
  getWorkflowVersionWithDAG,
  listWorkflowDefinitions,
  instantiateWorkflow,
  getWorkflowInstanceById,
  seedStandardWorkflowDefinitions,
} from "../../scm/contexts/workflow-engine/workflow-engine.context.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  buildParamSchema,
} from "../openapi.schemas.js";
import { SCM_ERROR_RESPONSES, SCM_TAG, handleDomainError } from "./shared.js";

export function registerScmV1WorkflowEngineRoutes(
  fastify: FastifyInstance,
): void {
  // ==========================================================================
  // 27. SCM LOGICAL MODEL v1 — WORKFLOW ENGINE (SLICE 4)
  // ==========================================================================
  fastify.post(
    "/workflow-engine/definitions",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Create a reusable DAG workflow definition",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const body =
          (request.body as Parameters<typeof createWorkflowDefinition>[0]) ||
          {};
        const result = await createWorkflowDefinition(body, actor);
        return reply.code(201).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/workflow-engine/definitions",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "List all registered DAG workflow definitions",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (_request, reply) => {
      try {
        await seedStandardWorkflowDefinitions();
        const result = await listWorkflowDefinitions();
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/workflow-engine/definitions/:defId/versions",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Create a draft version under a workflow definition",
        params: buildParamSchema("defId", "Workflow definition identifier."),
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { defId } = request.params as { defId: string };
        const body =
          (request.body as Partial<
            Parameters<typeof createWorkflowDefinitionVersion>[0]
          >) || {};
        const result = await createWorkflowDefinitionVersion(
          { workflowDefinitionId: defId, ...body },
          actor,
        );
        return reply.code(201).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/workflow-engine/versions/:versionId/tasks",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Add a task node specification to a workflow version",
        params: buildParamSchema("versionId", "Workflow version identifier."),
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { versionId } = request.params as { versionId: string };
        const body =
          (request.body as Partial<
            Parameters<typeof addTaskDefinitionToVersion>[0]
          >) || {};
        const result = await addTaskDefinitionToVersion(
          {
            workflowVersionId: versionId,
            taskTypeCode: body.taskTypeCode || "TASK",
            title: body.title || "Untitled Task",
            ...body,
          },
          actor,
        );
        return reply.code(201).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/workflow-engine/versions/:versionId/dependencies",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Add a DAG dependency edge to a workflow version",
        params: buildParamSchema("versionId", "Workflow version identifier."),
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { versionId } = request.params as { versionId: string };
        const body =
          (request.body as Partial<
            Parameters<typeof addDependencyDefinitionToVersion>[0]
          >) || {};
        const result = await addDependencyDefinitionToVersion(
          {
            workflowVersionId: versionId,
            predecessorTaskTypeCode: body.predecessorTaskTypeCode || "",
            successorTaskTypeCode: body.successorTaskTypeCode || "",
            ...body,
          },
          actor,
        );
        return reply.code(201).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/workflow-engine/versions/:versionId/publish",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Publish an immutable workflow definition version",
        params: buildParamSchema("versionId", "Workflow version identifier."),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const { versionId } = request.params as { versionId: string };
        const result = await publishWorkflowDefinitionVersion(versionId, actor);
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/workflow-engine/versions/:versionId",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Retrieve a workflow version along with its full task DAG",
        params: buildParamSchema("versionId", "Workflow version identifier."),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const { versionId } = request.params as { versionId: string };
        const result = await getWorkflowVersionWithDAG(versionId);
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.post(
    "/workflow-engine/instances/instantiate",
    {
      schema: {
        tags: [...SCM_TAG],
        summary: "Instantiate a published workflow version for a subject",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const actor = extractActorFromRequest(request);
        const body =
          (request.body as Parameters<typeof instantiateWorkflow>[0]) || {};
        const result = await instantiateWorkflow(body, actor);
        return reply.code(201).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );

  fastify.get(
    "/workflow-engine/instances/:instanceId",
    {
      schema: {
        tags: [...SCM_TAG],
        summary:
          "Retrieve a live workflow execution instance and task statuses",
        params: buildParamSchema("instanceId", "Workflow instance identifier."),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...SCM_ERROR_RESPONSES,
        },
      },
    },
    async (request, reply) => {
      try {
        const { instanceId } = request.params as { instanceId: string };
        const result = await getWorkflowInstanceById(instanceId);
        return reply.code(200).send(result);
      } catch (err) {
        return handleDomainError(err, reply);
      }
    },
  );
}
